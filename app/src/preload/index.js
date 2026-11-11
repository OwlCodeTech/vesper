"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");
const { createApi } = require("./api");

contextBridge.exposeInMainWorld("API", createApi(ipcRenderer, { webUtils }));
