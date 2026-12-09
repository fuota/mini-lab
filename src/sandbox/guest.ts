export const GUEST_SRC = `
"use strict";
var __fns = {};
function __handle(msg) {
  try {
    if (msg.type === "init") {
      for (var k in msg.sources) __fns[k] = (0, eval)("(" + msg.sources[k] + ")");
      return { id: msg.id, ok: true };
    }
    if (msg.type === "call") {
      var f = __fns[msg.fn];
      if (typeof f !== "function") throw new Error("no such function: " + msg.fn);
      return { id: msg.id, ok: true, value: f.apply(null, msg.args) };
    }
    throw new Error("bad message");
  } catch (e) {
    return { id: msg.id, ok: false, error: String((e && e.message) || e) };
  }
}
`;

/** Remove ambient capabilities from a Worker global before any generated code is evaluated. */
export const WORKER_HARDEN_SRC = `
(function () {
  var names = ["fetch","XMLHttpRequest","WebSocket","EventSource","importScripts","indexedDB","caches",
               "BroadcastChannel","SharedWorker","Worker","navigator","localStorage","sessionStorage"];
  for (var i = 0; i < names.length; i++) {
    try { Object.defineProperty(self, names[i], { value: undefined, configurable: false, writable: false }); } catch (e) {}
  }
})();
`;

export const WORKER_SRC = WORKER_HARDEN_SRC + GUEST_SRC + `
onmessage = function (e) { postMessage(__handle(e.data)); };
`;
