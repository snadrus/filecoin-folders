/* ProvenStorage host bridge for /provendeck/: load saved decks, queue fel-save ops, live grids, passkey sign. */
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
        if ((payload.want || payload.path) && data.bytes) done(data);
        else if (payload.deckHost && data.deckHost === payload.deckHost) done(data);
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

  function waitDeck() {
    return new Promise(function (resolve) {
      var tick = function () {
        var api = window.__deck;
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

  function deckJson(api) {
    var deck = api.deck();
    return JSON.stringify(deck);
  }

  function queueSave(api) {
    if (!embedded || !path) return;
    var raw = deckJson(api);
    var title = (document.getElementById("title") && document.getElementById("title").value) || api.deck().title || "";
    var savePath = path;
    var saveName = name;
    if (/\.pptx$/i.test(path)) {
      savePath = path.replace(/\.pptx$/i, ".psdeck");
      saveName = (name || path.split("/").pop() || "Untitled presentation").replace(/\.pptx$/i, ".psdeck");
    }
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
      label: title || saveName || savePath,
      status: "pending",
      stage: "saving",
      path: savePath,
      name: saveName,
      title: title,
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

  window.__gridHost = {
    listWorkbooks: function () {
      return ask({ deckHost: "list-grids" }, 6000).then(function (data) {
        return (data && data.books) || [];
      });
    },
    readWorkbook: function (source) {
      var gridPath = (source && (source.path || source.bookId)) || "";
      if (!gridPath) return Promise.resolve(null);
      return ask({ deckHost: "read-grid", path: gridPath }, 8000).then(function (data) {
        return (data && data.book) || null;
      });
    },
  };

  window.__deckPasskeySigner = {
    method: "passkey",
    address: "",
    name: "Passkey",
    sign: function (message) {
      return ask({ deckHost: "passkey-sign", message: message }, 60000).then(function (data) {
        if (!data || data.error || !data.signature) throw new Error((data && data.error) || "No passkey signer is available.");
        window.__deckPasskeySigner.address = data.address || "";
        return data.signature;
      });
    },
  };

  waitDeck().then(function (api) {
    var lower = (name || path).toLowerCase();
    var load = Promise.resolve();
    if (embedded && pieceCid && (lower.endsWith(".psdeck") || lower.endsWith(".pptx") || lower.endsWith(".json"))) {
      load = ask({ want: pieceCid, path: path }, 8000).then(function (data) {
        if (!data || !data.bytes) return;
        var bytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
        var fileName = name || path.split("/").pop() || "file";
        if (fileName.toLowerCase().endsWith(".pptx")) {
          feedFile("file-pptx", new File([bytes], fileName, { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }));
        } else {
          feedFile("file-deck", new File([bytes], fileName, { type: "application/vnd.feladeck+json" }));
        }
      });
    }
    load.then(function () {
      if (!embedded) return;
      var last = "";
      window.setInterval(function () {
        var raw = deckJson(api);
        if (raw === last) return;
        last = raw;
        queueSave(api);
      }, 1500);
    });
  });
})();
