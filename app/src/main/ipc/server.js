"use strict";

// IPC：局域网服务与配对。通道名不可修改，只能新增。
module.exports = function serverHandlers({ services }) {
  return {
    "server:runTool": async (event, tool, payload) => {
      const send = (name, value) => event.sender?.send?.("server:event", name, value);
      try {
        switch (tool) {
          case "start":
          case "start_server": {
            const info = await services.server.start(Number(payload) || 0);
            return { success: true, data: info.port ?? info };
          }
          case "stop":
          case "stop_server":
            await services.server.stop();
            return { success: true };
          case "health":
            return { success: true, data: { url: services.server.url("/health") } };
          case "mobile_info": {
            const info = await services.server.start();
            const url = services.server.buildLocalUrl("/");
            const qrDataUrl = await services.server.qrCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 1, width: 256 });
            return { success: true, data: { port: info.port ?? info, url, qrDataUrl } };
          }
          case "qr_send": {
            const filePath = typeof payload === "string" ? payload : (payload?.filePath || payload?.filename);
            const data = await services.server.shareFile(filePath, { oneShot: false, expiresInMs: 15 * 60 * 1000 });
            event.sender?.send?.("server:qrCodeGenerated", data);
            return { success: true, data };
          }
          case "list_shares":
            return { success: true, data: services.server.listShares() };
          case "unshare":
            return { success: true, data: { removed: services.server.unshare(payload) } };
          case "list_pending_pairings":
            return { success: true, data: services.pairing.listPending() };
          case "approve_pairing":
            return { success: true, data: services.pairing.approveByCode(payload?.code || "") };
          case "reject_pairing":
            return { success: true, data: { rejected: services.pairing.rejectByCode(payload?.code || "") } };
          case "list_devices":
            return { success: true, data: services.deviceStore.list() };
          case "revoke_device":
            return { success: true, data: { revoked: services.deviceStore.revoke(payload?.deviceId || "") } };
          default:
            return { success: false, error: "Unknown tool name" };
        }
      } catch (error) {
        return { success: false, error: error.message };
      }
    },
  };
};
