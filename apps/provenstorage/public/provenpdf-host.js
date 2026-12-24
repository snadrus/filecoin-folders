/* ProvenStorage host bridge for /provensign/: load saved PDFs, queue fel-save ops, O2 base CID, passkey sign. */
(function () {
  var params = new URLSearchParams(location.search);
  var embedded = params.get("fifolders") === "1";
  var path = params.get("path") || "";
  var name = params.get("name") || "";
  var pieceCid = params.get("pieceCid") || params.get("cid") || "";
  var channel;
  try {
    channel = new BroadcastChannel("fifolders-ops");
  } catch (err) {
    channel = null;
  }

  function ask(payload, timeoutMs) {
    return new Promise(function (resolve) {
      if (!channel) {
        resolve(null);
        return;
      }
      var nonce = Math.random().toString(36).slice(2);
      var done = function (value) {
        window.clearTimeout(timer);
        window.clearInterval(again);
        channel.removeEventListener("message", onMsg);
        resolve(value);
      };
      var onMsg = function (event) {
        var data = event.data;
        if (!data || data.nonce !== nonce) return;
        if ((payload.want || payload.path) && data.bytes && !payload.pdfHost) done(data);
        else if (payload.pdfHost && data.pdfHost === payload.pdfHost) done(data);
      };
      channel.addEventListener("message", onMsg);
      var send = function () {
        channel.postMessage(Object.assign({ nonce: nonce }, payload));
      };
      send();
      var again = window.setInterval(send, 700);
      var timer = window.setTimeout(function () {
        done(null);
      }, timeoutMs || 4000);
    });
  }

  function waitPdf() {
    return new Promise(function (resolve) {
      var tick = function () {
        var api = window.__pdf;
        if (api && api.ready) resolve(api);
        else window.setTimeout(tick, 50);
      };
      tick();
    });
  }

  function bytesToBase64(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function queueSave(bytes, title) {
    if (!embedded || !path || !bytes || bytes.length < 5) return;
    var id = "fel:" + path;
    var ops = [];
    try {
      ops = (JSON.parse(localStorage.getItem("fifolders:ops") || "{}").ops || []).filter(function (op) {
        return op.id !== id;
      });
    } catch (err) {
      ops = [];
    }
    ops.push({
      id: id,
      v: 1,
      kind: "fel-save",
      label: title || name || path,
      status: "pending",
      stage: "saving",
      path: path,
      name: name || path.split("/").pop() || "file.pdf",
      title: title || "",
      mime: "application/pdf",
      content: JSON.stringify({ kind: "provensign-pdf", title: title || "", file: bytesToBase64(bytes) }),
      volume: params.get("volume") || "",
      owner: params.get("owner") || "",
      pieceCid: pieceCid || undefined,
      created: Date.now(),
      updated: Date.now(),
    });
    localStorage.setItem("fifolders:ops", JSON.stringify({ v: 1, ops: ops }));
    try {
      var ping = new BroadcastChannel("fifolders-ops");
      ping.postMessage({ v: 1 });
      ping.close();
    } catch (err) {}
  }

  window.__pdfHost = {
    ensureBasePieceCid: function (bytes) {
      var payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      return ask({ pdfHost: "ensure-base", path: path, bytes: payload }, 60000).then(function (data) {
        if (!data || data.error || !data.pieceCid) throw new Error((data && data.error) || "Could not upload the unsigned PDF.");
        return data.pieceCid;
      });
    },
    passkeyAddress: function () {
      return ask({ pdfHost: "passkey-address" }, 60000).then(function (data) {
        if (!data || data.error || !data.address) throw new Error((data && data.error) || "No passkey signer is available.");
        window.__pdfHost.passkeyName = data.name || "Passkey";
        return data.address;
      });
    },
    signPasskeyMessage: function (message) {
      return ask({ pdfHost: "passkey-sign", message: message }, 60000).then(function (data) {
        if (!data || data.error || !data.signature) throw new Error((data && data.error) || "No passkey signer is available.");
        return { signature: data.signature, address: data.address || "", name: data.name || "Passkey" };
      });
    },
    passkeyName: "Passkey",
  };

  waitPdf().then(function (api) {
    var lower = (name || path).toLowerCase();
    var load = Promise.resolve();
    var baseline = null;
    if (embedded && (pieceCid || path) && (lower.endsWith(".pdf") || !lower)) {
      load = ask({ want: pieceCid || path, path: path }, 8000).then(function (data) {
        if (!data || !data.bytes) return;
        var bytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
        baseline = bytes;
        var fileName = name || path.split("/").pop() || "file.pdf";
        return api.openBytes(bytes, fileName);
      });
    }
    load.catch(function (err) {
      var status = document.getElementById("status");
      if (status) status.textContent = err && err.message ? err.message : "Could not open this PDF";
    });
    load.then(function () {
      if (!embedded) return;
      return Promise.resolve(api.saveBytes()).then(function (bytes) {
        if (bytes && bytes.length) baseline = bytes;
        window.setInterval(function () {
          Promise.resolve(api.saveBytes())
            .then(function (next) {
              if (!next || !next.length) return;
              if (baseline && sameBytes(baseline, next)) return;
              baseline = next;
              var title = (document.getElementById("title") && document.getElementById("title").value) || name || "";
              queueSave(next, title);
            })
            .catch(function () {});
        }, 1500);
      });
    });
  });
})();
