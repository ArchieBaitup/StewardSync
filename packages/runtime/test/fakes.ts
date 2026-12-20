/**
 * In-memory CharitySuite and Microsoft Graph, just enough of each API (as
 * documented in docs/research/FEASIBILITY.md) to exercise a full sync.
 */
type Raw = Record<string, any>;

export interface FakeState {
  contacts: Raw[];
  tags: { id: number; name: string; is_smart?: boolean }[];
  tagMembers: Record<number, number[]>;
  notes: { contactId: number; content: string }[];
  csUsers: Raw[];
  users: Raw[];
  groups: { id: string; displayName: string; securityEnabled: boolean; mailEnabled: boolean; groupTypes: string[]; mail: string | null; members: string[] }[];
  skus: { skuId: string; skuPartNumber: string; prepaidUnits: { enabled: number }; consumedUnits: number }[];
  calls: { method: string; url: string; body?: unknown }[];
  /** Make the next request whose URL contains this fail with the status. */
  failOn?: { match: string; status: number } | null;
}

export function fakeState(): FakeState {
  return { contacts: [], tags: [], tagMembers: {}, notes: [], csUsers: [], users: [], groups: [], skus: [], calls: [], failOn: null };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function fakeFetch(s: FakeState) {
  let seq = 1;
  return async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = (init.method ?? "GET").toUpperCase();
    const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : undefined;
    s.calls.push({ method, url: input, body });
    if (s.failOn && input.includes(s.failOn.match)) {
      const st = s.failOn.status;
      s.failOn = null;
      return json({ error: { message: "simulated failure" } }, st);
    }
    const path = url.pathname;

    // --- tokens
    if (url.host.startsWith("login.")) return json({ access_token: `tok-${url.host}`, token_type: "Bearer", expires_in: 3600 });

    // --- CharitySuite API v2
    if (url.host === "api.charitysuite.com") {
      const p = path.replace(/^\/v2/, "");
      const page = <T>(rows: T[]) => json({ data: rows, pagination: { next_page: null, num_results: rows.length } });
      if (method === "GET" && p === "/addressbook/contacts") return page(s.contacts);
      if (method === "GET" && p === "/account/users") return page(s.csUsers);
      if (method === "GET" && p === "/addressbook/tags") return page(s.tags);
      if (method === "GET" && p === "/addressbook/tag_resources") {
        const id = Number(url.searchParams.get("tag_ids[]"));
        return page((s.tagMembers[id] ?? []).map((c) => ({ tag_id: id, person: { type: "contact", id: c } })));
      }
      if (method === "POST" && p === "/addressbook/tag_resources") {
        (s.tagMembers[body.tag_id] ??= []).push(body.person.id);
        return json({ data: {} }, 201);
      }
      if (method === "DELETE" && p === "/addressbook/tag_resources") {
        const t = Number(url.searchParams.get("tag_id"));
        const c = Number(url.searchParams.get("contact_id"));
        s.tagMembers[t] = (s.tagMembers[t] ?? []).filter((x) => x !== c);
        return json({});
      }
      let m = p.match(/^\/addressbook\/contacts\/(\d+)$/);
      if (m) {
        const c = s.contacts.find((x) => x.id === Number(m![1]));
        if (!c) return json({ error: "not found" }, 404);
        if (method === "PUT") Object.assign(c, body);
        return json({ data: c });
      }
      m = p.match(/^\/addressbook\/contacts\/(\d+)\/notes$/);
      if (m && method === "POST") {
        s.notes.push({ contactId: Number(m[1]), content: body.content });
        return json({ data: { id: seq++ } }, 201);
      }
      return json({ error: `fake: no route ${method} ${p}` }, 404);
    }

    // --- Microsoft Graph
    if (url.host === "graph.microsoft.com") {
      const p = path.replace(/^\/v1\.0/, "");
      if (method === "GET" && p === "/users") return json({ value: s.users });
      if (method === "POST" && p === "/users") {
        if (s.users.some((u) => u.userPrincipalName.toLowerCase() === body.userPrincipalName.toLowerCase())) return json({ error: { message: "exists" } }, 400);
        const u = { id: `u-${seq++}`, userPrincipalName: body.userPrincipalName, mail: body.userPrincipalName, proxyAddresses: [`SMTP:${body.userPrincipalName}`], givenName: body.givenName, surname: body.surname, displayName: body.displayName, accountEnabled: true, assignedLicenses: [] as Raw[] };
        s.users.push(u);
        return json(u, 201);
      }
      if (method === "GET" && p === "/groups") return json({ value: s.groups.map(({ members, ...g }) => g) });
      if (method === "GET" && p === "/subscribedSkus") return json({ value: s.skus });
      let m = p.match(/^\/users\/([^/]+)$/);
      if (m) {
        const u = s.users.find((x) => x.id === decodeURIComponent(m![1]!));
        if (!u) return json({ error: { message: "not found" } }, 404);
        if (method === "PATCH") Object.assign(u, body);
        return method === "PATCH" ? new Response(null, { status: 204 }) : json(u);
      }
      m = p.match(/^\/users\/([^/]+)\/assignLicense$/);
      if (m && method === "POST") {
        const u = s.users.find((x) => x.id === m![1])!;
        u.assignedLicenses = [...u.assignedLicenses.filter((l: Raw) => !body.removeLicenses.includes(l.skuId)), ...body.addLicenses.map((l: Raw) => ({ skuId: l.skuId }))];
        return json(u);
      }
      m = p.match(/^\/users\/([^/]+)\/(revokeSignInSessions|authentication\/.*)$/);
      if (m) return json({ value: true });
      m = p.match(/^\/groups\/([^/]+)\/members\/microsoft\.graph\.user$/);
      if (m) return json({ value: (s.groups.find((g) => g.id === m![1])?.members ?? []).map((id) => ({ id })) });
      m = p.match(/^\/groups\/([^/]+)\/members\/\$ref$/);
      if (m && method === "POST") {
        const g = s.groups.find((x) => x.id === m![1])!;
        const uid = String(body["@odata.id"]).split("/").pop()!;
        if (g.members.includes(uid)) return json({ error: { message: "One or more added object references already exist" } }, 400);
        g.members.push(uid);
        return new Response(null, { status: 204 });
      }
      m = p.match(/^\/groups\/([^/]+)\/members\/([^/]+)\/\$ref$/);
      if (m && method === "DELETE") {
        const g = s.groups.find((x) => x.id === m![1])!;
        if (!g.members.includes(m[2]!)) return json({ error: { message: "not found" } }, 404);
        g.members = g.members.filter((x) => x !== m![2]);
        return new Response(null, { status: 204 });
      }
      return json({ error: { message: `fake: no route ${method} ${p}` } }, 404);
    }
    return json({ error: `fake: unknown host ${url.host}` }, 404);
  };
}
