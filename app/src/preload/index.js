"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const { createApi } = require("./api");

contextBridge.exposeInMainWorld("API", createApi(ipcRenderer));
