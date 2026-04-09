const clients = new Set();

function addClient(res) {
  clients.add(res);

  return () => {
    clients.delete(res);
  };
}

function sendEvent(eventName, payload) {
  const body = JSON.stringify(payload || {});
  const message = `event: ${eventName}\ndata: ${body}\n\n`;

  clients.forEach((res) => {
    try {
      res.write(message);
    } catch (err) {
      clients.delete(res);
    }
  });
}

module.exports = {
  addClient,
  sendEvent
};
