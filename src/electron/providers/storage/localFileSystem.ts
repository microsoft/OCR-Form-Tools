// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import fs from "fs";
import path from "path";
import rimraf from "rimraf";
import { BrowserWindow, dialog } from "electron";
import { IAsset, AssetState, AssetType, ILabelData, AssetLabelingState } from "../../../models/applicationState";
import { AssetService } from "../../../services/assetService";
import { constants } from "../../../common/constants";
import { strings } from "../../../common/strings";

// tslint:disable-next-line:no-var-requires
const FileType = require('file-type');

function ignoreMissingFile(error: NodeJS.ErrnoException): undefined {
    if (error.code !== "ENOENT") {
        throw error;
    }
    return undefined;
}

export default class LocalFileSystem {
    private readonly approvedRoots = new Map<string, Promise<string>>();

    constructor(private browserWindow: BrowserWindow) {
    }

    public async selectContainer(): Promise<string> {
        const result = await dialog.showOpenDialog(this.browserWindow, {
            title: strings.connections.providers.local.selectFolder,
            buttonLabel: strings.connections.providers.local.chooseFolder,
            properties: ["openDirectory", "createDirectory"],
        });

        if (result.canceled || result.filePaths.length !== 1) {
            return undefined;
        }

        const folderPath = this.normalizeRoot(result.filePaths[0]);
        const root = await fs.promises.realpath(folderPath);
        this.approvedRoots.set(folderPath, Promise.resolve(root));
        return folderPath;
    }

    public async isValidProjectConnection(folderPath: string, folderName?: string): Promise<boolean> {
        try {
            await this.approveSavedRoot(folderPath);
            const directory = await this.resolvePath(folderPath, folderName, true);
            return (await fs.promises.stat(directory)).isDirectory();
        } catch {
            return false;
        }
    }

    public async readText(folderPath: string, fileName: string): Promise<string> {
        return (await this.readBinary(folderPath, fileName)).toString();
    }

    public async getFileType(folderPath: string, fileName: string): Promise<Buffer> {
        return FileType.fromFile(await this.resolvePath(folderPath, fileName));
    }

    public async readBinary(folderPath: string, fileName: string): Promise<Buffer> {
        return fs.promises.readFile(await this.resolvePath(folderPath, fileName));
    }

    public async writeBinary(folderPath: string, fileName: string, contents: Buffer): Promise<void> {
        const filePath = await this.resolvePath(folderPath, fileName);
        const directory = path.dirname(filePath);
        await fs.promises.mkdir(directory, { recursive: true });

        // Replace the directory entry atomically without writing through an existing hard link.
        const temporaryDirectory = await fs.promises.mkdtemp(path.join(directory, ".fott-write-"));
        const temporaryFile = path.join(temporaryDirectory, "data");
        try {
            await fs.promises.writeFile(temporaryFile, contents, { flag: "wx" });
            await fs.promises.rename(temporaryFile, filePath);
        } finally {
            await fs.promises.unlink(temporaryFile).catch(ignoreMissingFile);
            await fs.promises.rmdir(temporaryDirectory);
        }
    }

    public writeText(folderPath: string, fileName: string, contents: string): Promise<void> {
        return this.writeBinary(folderPath, fileName, Buffer.from(contents));
    }

    public async deleteFile(folderPath: string, fileName: string): Promise<void> {
        const filePath = await this.resolvePath(folderPath, fileName);
        await fs.promises.unlink(filePath).catch(ignoreMissingFile);
    }

    public async isFileExists(folderPath: string, fileName: string): Promise<boolean> {
        const filePath = await this.resolvePath(folderPath, fileName);
        return !!await fs.promises.lstat(filePath).catch(ignoreMissingFile);
    }

    public async listFiles(folderPath: string, folderName?: string): Promise<string[]> {
        const directory = await this.resolvePath(folderPath, folderName, true);
        return this.listItems(directory, false);
    }

    public async listContainers(folderPath: string, folderName?: string): Promise<string[]> {
        const directory = await this.resolvePath(folderPath, folderName, true);
        return this.listItems(directory, true);
    }

    public async createContainer(folderPath: string, folderName: string): Promise<void> {
        await fs.promises.mkdir(await this.resolvePath(folderPath, folderName), { recursive: true });
    }

    public async deleteContainer(folderPath: string, folderName: string): Promise<void> {
        const directory = await this.resolvePath(folderPath, folderName);
        await new Promise<void>((resolve, reject) => {
            rimraf(directory, { disableGlob: true }, (error) => error ? reject(error) : resolve());
        });
    }

    public async getAssets(folderPath: string, folderName = ""): Promise<IAsset[]> {
        const files = new Set(await this.listFiles(folderPath, folderName));
        const assets = await Promise.all(Array.from(files, (filePath) => this.readAsset(filePath, folderName, files)));
        return assets.filter((asset) => asset !== null);
    }

    public async getAsset(folderPath: string, folderName: string, assetName: string): Promise<IAsset> {
        const filePath = await this.resolvePath(folderPath, assetName);
        const files = new Set(await this.listFiles(folderPath, folderName));
        return files.has(filePath) ? this.readAsset(filePath, folderName, files) : null;
    }

    private normalizeRoot(folderPath: string): string {
        if (typeof folderPath !== "string" || /[\x00-\x1f]/.test(folderPath) || !path.isAbsolute(folderPath)
            || (process.platform === "win32" && (path.parse(folderPath).root.length < 3
                || /^[\\/]{2}[?.][\\/]/.test(folderPath)))) {
            throw new Error("An absolute local storage folder is required.");
        }
        return path.resolve(folderPath);
    }

    private async approveSavedRoot(folderPath: string): Promise<void> {
        const folder = this.normalizeRoot(folderPath);
        if (this.approvedRoots.has(folder)) {
            return;
        }

        const approval = this.requestFolderAccess(folder);
        this.approvedRoots.set(folder, approval);
        try {
            await approval;
        } catch (error) {
            if (this.approvedRoots.get(folder) === approval) {
                this.approvedRoots.delete(folder);
            }
            throw error;
        }
    }

    private async requestFolderAccess(folder: string): Promise<string> {
        const localStrings = strings.connections.providers.local;
        const { response } = await dialog.showMessageBox(this.browserWindow, {
            type: "question",
            message: localStrings.confirmFolderAccess,
            detail: folder,
            buttons: [strings.common.cancel, localStrings.allowFolderAccess],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
        });
        if (response !== 1) {
            throw new Error("Access to the local storage folder was declined.");
        }
        return fs.promises.realpath(folder);
    }

    private async resolvePath(folderPath: string, relativePath = "", allowRoot = false): Promise<string> {
        if (typeof relativePath !== "string" || relativePath.includes("\0")) {
            throw new Error("Invalid local storage path.");
        }

        // Existing projects may store asset names with a single leading slash, relative to the connection.
        const name = relativePath.replace(/^\/(?![\\/])/, "");
        const parts = name.split(path.sep === "\\" ? /[\\/]/ : "/");
        if (path.isAbsolute(name) || parts.includes("..") || (process.platform === "win32" && parts.some((part) =>
            part !== "." && (/[:<>"|?*\x00-\x1f]|[. ]$/.test(part)
                || /^(?:CON|CONIN\$|CONOUT\$|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(part))))) {
            throw new Error("Invalid local storage path.");
        }

        const root = await this.approvedRoots.get(this.normalizeRoot(folderPath));
        if (!root || await fs.promises.realpath(root) !== root) {
            throw new Error("The local storage folder has not been approved.");
        }

        const filePath = path.resolve(root, name);
        const relative = path.relative(root, filePath);
        if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)
            || (!relative && !allowRoot)) {
            throw new Error("The path must stay inside the local storage folder.");
        }

        // Check each existing component before walking farther, including junctions on Windows.
        let current = root;
        for (const part of relative.split(path.sep).filter(Boolean)) {
            current = path.join(current, part);
            const stats = await fs.promises.lstat(current).catch(ignoreMissingFile);
            if (!stats) {
                break;
            }
            if (stats.isSymbolicLink()) {
                throw new Error("Local storage paths cannot use symbolic links.");
            }
        }
        return filePath;
    }

    private async listItems(directory: string, listDirectories: boolean): Promise<string[]> {
        const entries = await fs.promises.readdir(directory, { withFileTypes: true });
        return entries
            .filter((entry) => listDirectories ? entry.isDirectory() : entry.isFile())
            .map((entry) => path.join(directory, entry.name));
    }

    private async readAsset(filePath: string, folderName: string, files: Set<string>): Promise<IAsset> {
        const fileName = path.basename(filePath);
        const assetName = folderName ? `${folderName}/${fileName}` : fileName;
        const asset = await AssetService.createAssetFromFilePath(filePath, assetName, true);
        if (asset.type !== AssetType.Image && asset.type !== AssetType.TIFF && asset.type !== AssetType.PDF) {
            return null;
        }

        const labelFileName = `${filePath}${constants.labelFileExtension}`;
        if (files.has(labelFileName)) {
            asset.state = AssetState.Tagged;
            const labelData = JSON.parse(await fs.promises.readFile(labelFileName, "utf8")) as ILabelData;
            if (labelData) {
                asset.labelingState = labelData.labelingState || AssetLabelingState.ManuallyLabeled;
                asset.schema = labelData.$schema;
            }
        } else if (files.has(`${filePath}${constants.ocrFileExtension}`)) {
            asset.state = AssetState.Visited;
        }
        return asset;
    }
}
