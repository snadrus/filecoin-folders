/* ProvenStorage host bridge for /provenboard/: load saved boards, queue fel-save ops, O3 pieceCid, passkey sign. */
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
        if ((payload.want || payload.path) && data.bytes && !payload.boardHost) done(data);
        else if (payload.boardHost && data.boardHost === payload.boardHost) done(data);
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

  function waitBoard() {
    return new Promise(function (resolve) {
      var tick = function () {
        var api = window.__board;
        if (api && api.ready) resolve(api);
        else window.setTimeout(tick, 50);
      };
      tick();
    });
  }

  function feedFile(inputId, file) {
    var input = document.getElementById(inputId);
    if (!input) return;
    var transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function boardJson(api) {
    var raw = api.exportJson ? api.exportJson() : api.copyState ? api.copyState().raw : JSON.stringify(api.board());
    var title = (document.getElementById("title") && document.getElementById("title").value) || "";
    return title + "\n" + raw;
  }

  function boardContent(api) {
    if (api.exportJson) return api.exportJson();
    if (api.copyState) return api.copyState().raw;
    return JSON.stringify(api.board());
  }

  function queueSave(api) {
    if (!embedded || !path) return;
    var raw = boardContent(api);
    var title = (document.getElementById("title") && document.getElementById("title").value) || (api.board && api.board().title) || "";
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
      name: name || path.split("/").pop() || "Untitled board.psboard",
      title: title,
      mime: "application/vnd.felaboard+json",
      content: raw,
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

  window.__boardHost = {
    ensureBoardPieceCid: function (bytes) {
      var payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      return ask({ boardHost: "ensure-board", path: path, bytes: payload }, 60000).then(function (data) {
        if (!data || data.error || !data.pieceCid) throw new Error((data && data.error) || "Could not upload the board.");
        return data.pieceCid;
      });
    },
    passkeyAddress: function () {
      return ask({ boardHost: "passkey-address" }, 60000).then(function (data) {
        if (!data || data.error || !data.address) throw new Error((data && data.error) || "No passkey signer is available.");
        window.__boardHost.passkeyName = data.name || "Passkey";
        return data.address;
      });
    },
    signPasskeyMessage: function (message) {
      return ask({ boardHost: "passkey-sign", message: message }, 60000).then(function (data) {
        if (!data || data.error || !data.signature) throw new Error((data && data.error) || "No passkey signer is available.");
        return { signature: data.signature, address: data.address || "", name: data.name || "Passkey" };
      });
    },
    passkeyName: "Passkey",
  };

  waitBoard().then(function (api) {
    var lower = (name || path).toLowerCase();
    var load = Promise.resolve();
    if (embedded && pieceCid && (lower.endsWith(".psboard") || !lower)) {
      load = ask({ want: pieceCid, path: path }, 8000).then(function (data) {
        if (!data || !data.bytes) return;
        var bytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
        var fileName = name || path.split("/").pop() || "file.psboard";
        feedFile("file-board", new File([bytes], fileName, { type: "application/vnd.felaboard+json" }));
      });
    }
    load.catch(function (err) {
      var status = document.getElementById("status");
      if (status) status.textContent = err && err.message ? err.message : "Could not open this board";
    });
    load.then(function () {
      if (!embedded) return;
      var last = "";
      var tick = function () {
        var next = boardJson(api);
        if (!next || next === last) return;
        last = next;
        queueSave(api);
      };
      tick();
      window.setInterval(tick, 1500);
    });
  });
})();
