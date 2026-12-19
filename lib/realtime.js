const { EventEmitter } = require("events");

const realtimeBus = new EventEmitter();
realtimeBus.setMaxListeners(100);

function broadcastEvent(type, payload = {}, stationCode) {
  realtimeBus.emit("tapride_event", {
    type,
    stationCode,
    payload,
    timestamp: new Date().toISOString(),
  });
}

module.exports = { realtimeBus, broadcastEvent };
