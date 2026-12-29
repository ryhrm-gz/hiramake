/** An MCP client as the agents have one: the answer to `method`, by the older protocol, which has sessions. */
export const connect = async (url: string, authorization: string) => {
  let id = 0;
  let session: Record<string, string> = {};
  const post = async (body: object) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authorization,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        ...session,
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    const sessionId = response.headers.get("mcp-session-id");
    if (sessionId !== null) session = { "Mcp-Session-Id": sessionId };
    const text = await response.text();
    const json = text.startsWith("{") ? text : (/^data: (\{.*)$/m.exec(text)?.[1] ?? "null");
    return { status: response.status, body: JSON.parse(json) };
  };
  const ask = (method: string, params: object = {}) => post({ id: ++id, method, params });
  const initialized = await ask("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  if (initialized.status === 200) await post({ method: "notifications/initialized" });
  /** What a tool answers. */
  const call = async (name: string, input: object = {}) => {
    const { result } = (await ask("tools/call", { name, arguments: input })).body;
    const contentOf = (type: string) => result.content.find((block: any) => block.type === type);
    return { text: contentOf("text").text as string, image: contentOf("image"), isError: result.isError === true };
  };
  const show = (html: string) => call("show_artifact", { title: "Chart", html });
  return { status: initialized.status, ask, call, show };
};
