"use strict";

// IPC：订阅。通道名不可修改，只能新增。
module.exports = function subscriptionsHandlers({ services, senderFor }) {
  return {
    "subscription:get": (event) => {
      const subscriptions = services.subscriptions.all();
      senderFor(event)?.send("subscriptions:loaded", subscriptions);
      // 同时返回数组，便于自写界面直接 await；原版界面仍使用事件。
      return subscriptions;
    },
    "subscription:runNow": async (_event, id) => {
      const item = services.subscriptions.all().find((entry) => entry.id === id);
      if (!item) return { ok: false, error: "Subscription not found" };
      if (!services.subscriptionRunner) return { ok: false, error: "Subscription runner unavailable" };
      const results = await services.subscriptionRunner.runDue([item]);
      return results[0] || { ok: false, error: "No result" };
    },
    "subscription:add": (_event, subscription) => { services.subscriptions.add(subscription); return undefined; },
    "subscription:remove": (_event, id) => { services.subscriptions.remove(id); return undefined; },
    "subscription:update": (_event, subscription) => { services.subscriptions.update(subscription); return undefined; },
    "subscription:export": async (_event, targetPath) => {
      if (targetPath) { services.subscriptions.exportTo(targetPath); return { canceled: false, filePath: targetPath }; }
      return services.subscriptions.exportWithDialog(services.dialog || require("electron").dialog);
    },
    "subscription:import": async (event, sourcePath) => {
      const result = sourcePath
        ? { canceled: false, subscriptions: services.subscriptions.importFile(sourcePath) }
        : await services.subscriptions.importWithDialog(services.dialog || require("electron").dialog);
      if (result?.subscriptions) senderFor(event)?.send("subscriptions:imported", result.subscriptions);
      return result;
    },
  };
};
