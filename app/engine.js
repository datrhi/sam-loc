export function makeEngine(e) {
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  return (request) => {
    const input = encoder.encode(JSON.stringify(request));
    const p = e.alloc(input.length);
    let raw;
    try {
      new Uint8Array(e.memory.buffer, p, input.length).set(input);
      const out = e.run(p, input.length);
      raw = decoder.decode(
        new Uint8Array(e.memory.buffer, out, e.result_len()),
      );
    } finally {
      e.release(p, input.length);
    }
    const result = JSON.parse(raw);
    if (!result.ok) throw Error(result.error);
    return result.value;
  };
}
export async function loadEngine() {
  const response = await fetch(new URL("./wasm/samloc.wasm", import.meta.url));
  if (!response.ok) throw Error("Chưa tải được engine WASM");
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
    {},
  );
  return makeEngine(instance.exports);
}
