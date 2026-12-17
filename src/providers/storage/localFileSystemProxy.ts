// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { IpcRendererProxy } from "../../common/ipcRendererProxy";
import { IStorageProvider } from "./storageProviderFactory";
import { IAssetProvider } from "./assetProviderFactory";
import { IAsset, StorageType } from "../../models/applicationState";

const PROXY_NAME = "LocalFileSystem";

/**
 * Options for Local File System
 * @member folderPath - Path to folder being used in provider
 */
export interface ILocalFileSystemProxyOptions {
    folderPath: string;
}

/**
 * Storage Provider for Local File System. Only available in Electron application
 * Leverages the IpcRendererProxy
 */
export class LocalFileSystemProxy implements IStorageProvider, IAssetProvider {
    /**
     * @returns - StorageType.Local
     */
    public storageType: StorageType.Local;
    constructor(private options?: ILocalFileSystemProxyOptions) {
        if (!this.options) {
            this.options = {
                folderPath: null,
            };
        }
    }

    /**
     * Select container for use in provider
     */
    public selectContainer(): Promise<string> {
        return IpcRendererProxy.send(`${PROXY_NAME}:selectContainer`);
    }

    /**
     * Read text from file
     * @param fileName - Name of file from which to read text
     */
    public readText(fileName: string): Promise<string> {
        return IpcRendererProxy.send(`${PROXY_NAME}:readText`, [this.options.folderPath, fileName]);
    }

    public isValidProjectConnection(folderName?: string): Promise<boolean> {
        return IpcRendererProxy.send(`${PROXY_NAME}:isValidProjectConnection`,
            [this.options.folderPath, folderName || ""]);
    }

    public getFileType(fileName: string): Promise<any> {
        return IpcRendererProxy.send(`${PROXY_NAME}:getFileType`, [this.options.folderPath, fileName]);
    }

    /**
     * Read buffer from file
     * @param fileName Name of file from which to read buffer
     */
    public readBinary(fileName: string): Promise<Buffer> {
        return IpcRendererProxy.send(`${PROXY_NAME}:readBinary`, [this.options.folderPath, fileName]);
    }

    /**
     * Delete file
     * @param fileName Name of file to delete
     */
    public deleteFile(fileName: string): Promise<void> {
        return IpcRendererProxy.send(`${PROXY_NAME}:deleteFile`, [this.options.folderPath, fileName]);
    }

    /**
     * Write text to file
     * @param fileName Name of target file
     * @param contents Contents to be written
     */
    public writeText(fileName: string, contents: string): Promise<void> {
        return IpcRendererProxy.send(`${PROXY_NAME}:writeText`, [this.options.folderPath, fileName, contents]);
    }

    /**
     * Write buffer to file
     * @param fileName Name of target file
     * @param contents Contents to be written
     */
    public writeBinary(fileName: string, contents: Buffer): Promise<void> {
        return IpcRendererProxy.send(`${PROXY_NAME}:writeBinary`, [this.options.folderPath, fileName, contents]);
    }

    /**
     * List files in directory
     * @param folderName - Name of folder from which to list files
     * @param ext - NOT CURRENTLY USED IN IMPLEMENTATION.
     */
    public listFiles(folderName?: string, ext?: string): Promise<string[]> {
        return IpcRendererProxy.send(`${PROXY_NAME}:listFiles`, [this.options.folderPath, folderName || ""]);
    }

    /**
     * check file is exists
     * @param fileName Name of target file
     */
    public isFileExists(fileName: string): Promise<boolean> {
        return IpcRendererProxy.send(`${PROXY_NAME}:isFileExists`, [this.options.folderPath, fileName]);
    }

    /**
     * List directories inside another directory
     * @param folderName - Directory from which to list directories
     */
    public listContainers(folderName?: string): Promise<string[]> {
        return IpcRendererProxy.send(`${PROXY_NAME}:listContainers`, [this.options.folderPath, folderName || ""]);
    }

    /**
     * Create local directory
     * @param folderName - Name of directory to create
     */
    public createContainer(folderName: string): Promise<void> {
        return IpcRendererProxy.send(`${PROXY_NAME}:createContainer`, [this.options.folderPath, folderName]);
    }

    /**
     * Delete directory
     * @param folderName - Name of directory to delete
     */
    public deleteContainer(folderName: string): Promise<void> {
        return IpcRendererProxy.send(`${PROXY_NAME}:deleteContainer`, [this.options.folderPath, folderName]);
    }

    /**
     * Retrieve assets from directory
     * @param folderName - Directory containing assets
     */
    public getAssets(folderName?: string): Promise<IAsset[]> {
        return IpcRendererProxy.send(`${PROXY_NAME}:getAssets`, [this.options.folderPath, folderName || ""]);
    }

    public getAsset(folderName: string, assetName: string): Promise<IAsset> {
        return IpcRendererProxy.send(`${PROXY_NAME}:getAsset`, [this.options.folderPath, folderName || "", assetName]);
    }
}
