export class Online {
  constructor(state, error, connection) {
    this.onState = state;
    this.onError = error;
    this.onConnection = connection;
    this.stopped = true;
    this.retry = 0;
  }
  async enter(mode, data) {
    const r = await fetch(
      mode === "create" ? "/api/rooms" : `/api/rooms/${data.code}/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      },
    );
    const v = await r.json();
    if (!r.ok) throw Error(v.error);
    localStorage.setItem("sam-loc-room", JSON.stringify(v));
    this.connect(v);
    return v;
  }
  resume() {
    let v;
    try {
      v = JSON.parse(localStorage.getItem("sam-loc-room"));
    } catch {}
    if (!v?.token) return false;
    this.connect(v);
    return true;
  }
  connect(v) {
    this.disconnect();
    this.credentials = v;
    this.stopped = false;
    this.open();
  }
  open() {
    if (this.stopped) return;
    this.onConnection("connecting");
    const ws = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/rooms/${this.credentials.code}/socket`,
    );
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.last = Date.now();
      ws.send(JSON.stringify({ type: "auth", token: this.credentials.token }));
      this.beat = setInterval(() => {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" }));
        if (Date.now() - this.last > 35000) ws.close();
      }, 10000);
    };
    ws.onmessage = (e) => {
      this.last = Date.now();
      const v = JSON.parse(e.data);
      if (v.type === "state") {
        v.receivedAt = Date.now();
        this.state = v;
        this.onConnection("connected");
        this.onState(v);
      } else if (v.type === "error") this.onError(v.error);
    };
    ws.onclose = (e) => {
      clearInterval(this.beat);
      if (this.stopped || this.ws !== ws) return;
      this.onConnection("disconnected");
      if (e.code === 1008 || e.code === 4001) {
        this.onError("Ghế không hợp lệ hoặc đang mở ở thiết bị khác.");
        return;
      }
      this.timer = setTimeout(
        () => this.open(),
        Math.min(1000 * 2 ** this.retry++, 10000),
      );
    };
    ws.onerror = () => ws.close();
  }
  send(v) {
    if (this.ws?.readyState !== 1) {
      this.onError("Đang mất kết nối, hãy chờ kết nối lại.");
      return;
    }
    this.ws.send(
      JSON.stringify({
        ...v,
        id: crypto.randomUUID(),
        revision: this.state?.game?.revision,
      }),
    );
  }
  disconnect() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.beat);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
    }
    this.ws = null;
  }
}
