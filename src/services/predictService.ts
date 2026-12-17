import _ from "lodash";
import { getAPIVersion } from "../common/utils";
import { AppError, ErrorCode, IProject } from "../models/applicationState";
import { constants } from "../common/constants";
import { interpolate, strings } from "../common/strings";
import ServiceHelper from "./serviceHelper";

export enum AutoLabelingStatus {
    none,
    running,
    done
}
export class PredictService {

    constructor(private project: IProject) {
    }
    public async getPrediction(document: string | File, options?: { modelID: string; pageRange?: string }): Promise<any> {
        const modelID = options ? options.modelID : this.project.predictModelId;
        if (!modelID) {
            throw new AppError(
                ErrorCode.PredictWithoutTrainForbidden,
                strings.errors.predictWithoutTrainForbidden.message,
                strings.errors.predictWithoutTrainForbidden.title);
        }
        const analyzeUrl = this.getModelUrl(modelID);
        analyzeUrl.pathname += "/analyze";
        analyzeUrl.searchParams.set("includeTextDetails", "true");
        if (options?.pageRange) {
            analyzeUrl.searchParams.set(constants.pages, options.pageRange);
        }

        const file = typeof document === "string" ? undefined : document;
        const headers = {
            "Content-Type": file ? file.type : "application/json",
            "cache-control": "no-cache",
        };
        const body = file ?? JSON.stringify({ source: document });
        const apiKey = this.project.apiKey as string;
        let response: Response;
        try {
            response = await ServiceHelper.fetchWithAutoRetry(analyzeUrl.href, { method: "POST", body, headers }, apiKey);
        } catch (err) {
            if (err?.response?.status === 404) {
                throw new AppError(
                    ErrorCode.ModelNotFound,
                    interpolate(strings.errors.modelNotFound.message, { modelID })
                );
            } else {
                ServiceHelper.handleServiceError({ ...err, endpoint: analyzeUrl.href });
            }
        }

        const operationUrl = ServiceHelper.getFormRecognizerOperationUrl(response, analyzeUrl);
        return this.poll(async () => {
            const result = await ServiceHelper.fetchWithAutoRetry(operationUrl.href, { headers }, apiKey);
            return result.json();
        }, 120000, 500);
    }

    public async getConfiguredModel(): Promise<any> {
        const modelUrl = this.getModelUrl(this.project.predictModelId);
        const response = await ServiceHelper.fetchWithAutoRetry(modelUrl.href, {}, this.project.apiKey as string);
        return response.json();
    }

    private getModelUrl(modelID: string): URL {
        const endpoint = ServiceHelper.getFormRecognizerEndpoint(this.project.apiUriBase);
        const apiVersion = encodeURIComponent(getAPIVersion(this.project.apiVersion));
        const modelsPath = interpolate(constants.apiModelsPath, { apiVersion });
        return new URL(`${modelsPath}/${encodeURIComponent(modelID)}`, endpoint.origin);
    }

    private poll = (func: () => Promise<any>, timeout: number, interval: number): Promise<any> => {
        const endTime = Number(new Date()) + (timeout || 10000);
        interval = interval || 100;

        const checkSucceeded = (resolve, reject) => {
            func().then((data) => {
                const status = data.status.toLowerCase();
                if (status === constants.statusCodeSucceeded) {
                    resolve(data);
                } else if (status === constants.statusCodeFailed) {
                    reject(_.get(data, "analyzeResult.errors[0]", "Generic error during prediction"));
                } else if (Number(new Date()) < endTime) {
                    // If the request isn't succeeded and the timeout hasn't elapsed, go again
                    setTimeout(checkSucceeded, interval, resolve, reject);
                } else {
                    // Didn't succeeded after too much time, reject
                    reject("Timed out, please try other file.");
                }
            }).catch(reject);
        };

        return new Promise(checkSucceeded);
    }
}
