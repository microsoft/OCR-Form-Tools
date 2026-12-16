// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import Guard from "../common/guard";
import { IProject } from "../models/applicationState";
import { IStorageProvider, StorageProviderFactory } from "../providers/storage/storageProviderFactory";
import { constants } from "../common/constants";
import ServiceHelper from "./serviceHelper";
import { strings } from "../common/strings";
import { getAPIVersion } from "../common/utils";

const formRecognizerHostname = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:cognitiveservices\.azure\.(?:com|us|cn)|api\.cognitive\.(?:microsoft\.(?:com|us)|azure\.cn))$/;

export enum OcrStatus {
    loadingFromAzureBlob = "loadingFromAzureBlob",
    runningOCR = "runningOCR",
    done = "done",
    failed = "failed",
}

/**
 * @name - OCR Service
 * @description - Functions for dealing with OCR
 */
export class OCRService {
    private storageProviderInstance: IStorageProvider;

    constructor(private project: IProject) {
        Guard.null(project);
    }

    /**
     * get recognized text from OCR service
     * @param filePath - filepath sent to OCR
     * @param fileName - name of OCR file
     */
    public async getRecognizedText(
        filePath: string,
        fileName: string,
        mimeType: string,
        onStatusChanged?: (ocrStatus: OcrStatus) => void,
        rewrite?: boolean
    ): Promise<any> {
        Guard.empty(filePath);
        Guard.empty(this.project.apiUriBase);

        const notifyStatusChanged = (ocrStatus: OcrStatus) => onStatusChanged && onStatusChanged(ocrStatus);
        const ocrFileName = decodeURIComponent(`${fileName}${constants.ocrFileExtension}`);

        let ocrJson;
        try {
            notifyStatusChanged(OcrStatus.loadingFromAzureBlob);
            ocrJson = await this.readOcrFile(ocrFileName);
            if (!this.isValidOcrFormat(ocrJson) || rewrite) {
                ocrJson = await this.fetchOcrUriResult(filePath, fileName, ocrFileName, mimeType);
            }
        } catch (e) {
            notifyStatusChanged(OcrStatus.runningOCR);
            ocrJson = await this.fetchOcrUriResult(filePath, fileName, ocrFileName, mimeType);
        } finally {
            if (ocrJson) {
                notifyStatusChanged(OcrStatus.done);
            }
            else {
                notifyStatusChanged(OcrStatus.failed);
            }
        }
        return ocrJson;
    }

    /**
     * Get Storage Provider from project's target connection
     */
    protected get storageProvider(): IStorageProvider {
        if (!this.storageProviderInstance) {
            this.storageProviderInstance = StorageProviderFactory.create(
                this.project.sourceConnection.providerType,
                this.project.sourceConnection.providerOptions,
            );
        }

        return this.storageProviderInstance;
    }

    private readOcrFile = async (ocrFileName: string) => {
        const json = await this.storageProvider.readText(ocrFileName, true);
        if (json !== null) {
            return new Promise((resolve, reject) => {
                resolve(JSON.parse(json));
            });
        }
    }

    private fetchOcrUriResult = async (filePath: string, fileName: string, ocrFileName: string, mimeType: string) => {
        try {
            const endpoint = new URL(this.project.apiUriBase);
            if (endpoint.protocol !== "https:" || !formRecognizerHostname.test(endpoint.hostname) ||
                endpoint.port || endpoint.username || endpoint.password ||
                endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
                throw new Error("OCR requires a valid Azure Form Recognizer HTTPS endpoint.");
            }

            const apiVersion = getAPIVersion(this.project?.apiVersion);
            const analyzeUrl = new URL(`/formrecognizer/${apiVersion}/layout/analyze`, endpoint.origin);
            const apiKey = this.project.apiKey as string;
            let body: BodyInit;
            let headers: HeadersInit;
            if (filePath.startsWith("file:")) {
                const bodyAndType = await Promise.all(
                    [
                        this.storageProvider.readBinary(decodeURI(fileName)),
                        this.storageProvider.getFileType(decodeURI(fileName))
                    ]
                );
                body = bodyAndType[0];
                headers = { "Content-Type": mimeType, "cache-control": "no-cache" };
            } else {
                body = JSON.stringify({ url: filePath });
                headers = { "Content-Type": "application/json" };
            }
            const response = await ServiceHelper.fetchWithAutoRetry(
                analyzeUrl.href,
                { method: "POST", body, headers },
                apiKey,
            );

            const operationLocation = response.headers.get("operation-location");
            if (!operationLocation) {
                throw new Error("The OCR response is missing the operation location.");
            }
            const operationUrl = new URL(operationLocation, analyzeUrl.href);
            if (operationUrl.protocol !== "https:" || operationUrl.origin !== endpoint.origin ||
                operationUrl.username || operationUrl.password) {
                throw new Error("The OCR operation location must use the configured Form Recognizer origin.");
            }

            const data = await this.poll(
                async () => {
                    const result = await ServiceHelper.fetchWithAutoRetry(operationUrl.href, { headers }, apiKey);
                    return result.json();
                },
                120000,
                1500,
            );
            await this.save(ocrFileName, data);
            return data;
        } catch (error) {
            if (error?.message === "Network Error" || error?.response?.status === 400) {
                throw new Error(strings.errors.getOcrError.message);
            }
            throw error;
        }
    }

    /**
     * Save OCR
     * @param metadata - Metadata for asset
     */
    private async save(fileName: string, ocrJson: any): Promise<any> {
        Guard.empty(fileName);
        Guard.null(ocrJson);

        await this.storageProvider.writeText(fileName, JSON.stringify(ocrJson, null, 4));
        return ocrJson;
    }

    /**
     * Poll function to repeatly check if request succeeded
     * @param func - function that will be called repeatly
     * @param timeout - timeout
     * @param interval - interval
     */
    private poll = (func: () => Promise<any>, timeout: number, interval: number): Promise<any> => {
        const endTime = Number(new Date()) + (timeout || 10000);
        interval = interval || 100;

        const checkSucceeded = (resolve, reject) => {
            func().then((data) => {
                if (data.status.toLowerCase() === constants.statusCodeSucceeded) {
                    resolve(data);
                } else if (Number(new Date()) < endTime) {
                    // If the request isn't succeeded and the timeout hasn't elapsed, go again
                    setTimeout(checkSucceeded, interval, resolve, reject);
                } else {
                    // Didn't succeeded after too much time, reject
                    reject(new Error("Timed out for getting Layout results"));
                }
            }).catch(reject);
        };

        return new Promise(checkSucceeded);
    }

    private isValidOcrFormat = (ocr): boolean => {
        return ocr && ocr.analyzeResult && ocr.analyzeResult.readResults;
    }
}
