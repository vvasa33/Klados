const $ = (s) => document.querySelector(s),
  put = (s, t) => ($(s).textContent = t);
let data,
  selected,
  memory = false;
const endpoint = (route) => (memory ? route + "?memory" : route);
const form = $("form"),
  dialog = $("dialog");
async function load(body) {
  const r = await fetch(endpoint("/state"), {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + location.hash.slice(1) },
    body: body && JSON.stringify(body),
  });
  if (!r.ok)
    throw Error(
      r.status === 403
        ? "Open the full private URL printed by Klados."
        : await r.text(),
    );
  data = await r.json();
  put("#suggestions", "");
  if (data.suggestions.length) {
    const title = document.createElement("h3");
    title.textContent = "Suggested from handoffs";
    $("#suggestions").append(title);
    for (const draft of data.suggestions) {
      const b = document.createElement("button");
      b.textContent = "Review · " + draft.goal;
      b.onclick = () =>
        openForm({ ...draft, next: "Revisit if the referenced files change." });
      $("#suggestions").append(b);
    }
  }
  $("#semantic").hidden = !data.semantic;
  put("#repo", data.project + " / " + data.branch);
  put(
    "#message",
    data.items.length +
      " saved · Checked at " +
      new Date().toLocaleTimeString() +
      " · Working tree " +
      data.head.slice(0, 8),
  );
  if (body) {
    selected = null;
    $("#search").value = "";
  }
  draw();
}
function draw() {
  const q = $("#search").value.trim().toLowerCase();
  const items = data.items.filter((x) => x.brief.toLowerCase().includes(q));
  selected = items.find((x) => x.id === selected?.id) || items[0];
  const nav = $("nav");
  nav.replaceChildren();
  for (const x of items) {
    const b = document.createElement("button"),
      s = document.createElement("small");
    b.textContent = x.goal;
    s.textContent = (x.changed ? "⚠ Recheck" : "✓ Matching") + " · " + x.branch;
    b.append(s);
    b.setAttribute("aria-current", String(x === selected));
    b.onclick = () => {
      selected = x;
      draw();
    };
    nav.append(b);
  }
  $("#empty").hidden = !!data.items.length;
  $("#detail").hidden = !selected;
  if (!selected) {
    if (data.items.length)
      nav.textContent = memory
        ? "No matching decisions"
        : "No matching handoffs";
    return;
  }
  const x = selected;
  put("#title", x.goal);
  put("#why", x.why || "No decision recorded.");
  put("#next", x.next);
  put("#stamp", new Date(Number(x.id)).toLocaleString());
  put(
    "#revision",
    x.branch +
      " / " +
      x.head.slice(0, 8) +
      " → " +
      data.branch +
      " / " +
      data.head.slice(0, 8),
  );
  put("#badge", x.changed ? "Recheck before continuing" : "References match");
  $("#badge").className = x.changed ? "warn" : "";
  put("details pre", brief());
  $("#refs").replaceChildren();
  for (const ref of x.refs) {
    const line = document.createElement("div"),
      status = document.createElement("span");
    line.textContent = ref.file;
    status.className = ref.status;
    status.textContent = ref.status;
    line.append(status);
    $("#refs").append(line);
    if (ref.status === "changed") {
      const button = document.createElement("button"),
        patch = document.createElement("pre");
      button.textContent = "View commit diff";
      patch.className = "patch";
      patch.hidden = true;
      button.onclick = async () => {
        if (!patch.hidden) {
          patch.hidden = true;
          button.textContent = "View commit diff";
          return;
        }
        button.disabled = true;
        try {
          const response = await fetch(endpoint("/diff"), {
            method: "POST",
            headers: { Authorization: "Bearer " + location.hash.slice(1) },
            body: JSON.stringify({ id: x.id, file: ref.file }),
          });
          patch.textContent = response.ok
            ? "Saved commit → working tree. Unsaved edits at capture are not the baseline.\n\n" +
              (await response.text())
            : "Diff unavailable. Check the commit locally.";
        } catch {
          patch.textContent = "Cannot reach Klados.";
        }
        button.disabled = false;
        patch.hidden = false;
        button.textContent = "Hide diff";
      };
      $("#refs").append(button, patch);
    }
  }
}
function brief() {
  const intent = $("#intent").value;
  return selected.brief + (intent ? "\n\nRecipient task: " + intent : "");
}
$("#intent").onchange = () => put("details pre", brief());
async function confirmCurrent() {
  const id = selected.id,
    version = JSON.stringify(selected.refs),
    before = brief();
  try {
    await load();
  } catch (e) {
    put("#message", "Cannot recheck. " + e.message);
    return false;
  }
  if (
    id !== selected?.id ||
    version !== JSON.stringify(selected.refs) ||
    before !== brief()
  ) {
    put(
      "#message",
      "Evidence changed. Review the updated brief before exporting again.",
    );
    return false;
  }
  return true;
}
$("#lookup").oninput = () => {
  const query = $("#lookup").value.trim().toLowerCase(),
    matches = $("#matches");
  matches.replaceChildren();
  if (!query || !data) return;
  for (const file of data.files
    .filter((f) => f.toLowerCase().includes(query))
    .slice(0, 6)) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = file;
    b.onclick = () => {
      const field = form.elements.paths;
      field.value = [
        ...new Set([...field.value.split("\n"), file].filter(Boolean)),
      ].join("\n");
      $("#lookup").value = "";
      matches.replaceChildren();
      $("#lookup").focus();
    };
    matches.append(b);
  }
  if (!matches.childElementCount)
    matches.textContent = "No matching tracked files";
};
const palette = $("#palette");
const request = async (url) => {
  const r = await fetch(url, {
    headers: { Authorization: "Bearer " + location.hash.slice(1) },
  });
  if (!r.ok) throw Error("Cannot load project");
  return r.json();
};
let records = [];
$("#find").onclick = async () => {
  palette.showModal();
  $("#all").value = "";
  $("#all").focus();
  put("#results", "Searching…");
  try {
    const sets = await Promise.all([
      request("/state"),
      request("/state?memory"),
    ]);
    records = sets
      .flatMap((s, i) => s.items.map((x) => ({ ...x, memory: !!i })))
      .sort((a, b) => Number(b.id) - Number(a.id));
    $("#all").oninput();
  } catch (e) {
    put("#results", e.message);
  }
};
$("#semantic").onclick = async () => {
  const button = $("#semantic"),
    query = $("#all").value.trim();
  if (!query) {
    put("#results", "Enter a search phrase first.");
    return;
  }
  button.disabled = true;
  put("#results", "Comparing decisions locally…");
  try {
    const response = await fetch("/semantic", {
      method: "POST",
      headers: { Authorization: "Bearer " + location.hash.slice(1) },
      body: JSON.stringify({ query }),
    });
    if (!response.ok)
      throw Error("Check the local embedding service or use text search.");
    const hits = await response.json();
    if (query === $("#all").value.trim())
      showResults(
        hits
          .map((x) => records.find((row) => row.memory && row.id === x.id))
          .filter(Boolean),
      );
  } catch (e) {
    put("#results", e.message);
  } finally {
    button.disabled = false;
  }
};
$("#closeFind").onclick = () => palette.close();
$("#all").oninput = () => {
  const rows = records
    .filter((x) =>
      x.brief.toLowerCase().includes($("#all").value.toLowerCase()),
    )
    .slice(0, 30);
  showResults(rows);
};
function showResults(rows) {
  put("#results", rows.length ? "" : "No results");
  for (const row of rows) {
    const b = document.createElement("button");
    b.textContent = (row.memory ? "Decision · " : "Handoff · ") + row.goal;
    b.onclick = async () => {
      palette.close();
      if (row.memory !== memory) await switchView();
      else await load();
      if (row.memory === memory) {
        $("#search").value = "";
        selected = row;
        draw();
      }
    };
    $("#results").append(b);
  }
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !dialog.open) {
    e.preventDefault();
    $("#find").click();
  }
  if (e.key === "Enter" && e.target === $("#all"))
    $("#results button")?.click();
});
function theme(dark) {
  document.body.classList.toggle("dark", dark);
  put("#theme", dark ? "◑　Light mode" : "◐　Dark mode");
}
theme(localStorage.getItem("klados-theme") === "dark");
$("#theme").onclick = () => {
  theme(!document.body.classList.contains("dark"));
  localStorage.setItem(
    "klados-theme",
    document.body.classList.contains("dark") ? "dark" : "light",
  );
};
$("#tasks").onclick = () => memory && switchView();
$("#notes").onclick = () => !memory && switchView();
async function switchView() {
  if ($("#switch").disabled) return;
  const b = $("#switch");
  b.disabled = true;
  $("section").inert = true;
  $("#add").disabled = true;
  memory = !memory;
  selected = null;
  $("#search").value = "";
  try {
    await load();
    $("#tasks").setAttribute("aria-pressed", String(!memory));
    $("#notes").setAttribute("aria-pressed", String(memory));
    put("h1", memory ? "Decisions" : "Handoffs");
    put("#switch", memory ? "Handoffs" : "Decisions");
    put("#add", memory ? "＋ New decision" : "＋ New handoff");
    put(
      "#empty h2",
      memory ? "Record your first decision" : "Save your first checkpoint",
    );
    put("form h2", memory ? "New decision" : "New handoff");
    $("#search").setAttribute(
      "aria-label",
      memory ? "Search decisions" : "Search handoffs",
    );
    put("form .primary", memory ? "Save decision" : "Save handoff");
  } catch (e) {
    memory = !memory;
    put("#message", e.message);
    if (data) draw();
  } finally {
    b.disabled = false;
    $("section").inert = false;
    $("#add").disabled = false;
  }
}
function openForm(x) {
  $("#matches").replaceChildren();
  form.reset();
  form.elements.why.required = memory;
  if (memory)
    form.elements.next.value = "Revisit if the referenced files change.";
  put("[role=alert]", "");
  if (x) {
    for (const k of ["goal", "why", "next"]) form.elements[k].value = x[k];
    form.elements.paths.value = x.refs.map((r) => r.file).join("\n");
  }
  dialog.showModal();
}
$("#add").onclick = $("#start").onclick = () => openForm();
$("#follow").onclick = () => openForm(selected);
$("#cancel").onclick = () => dialog.close();
form.onsubmit = async (e) => {
  e.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  values.paths = values.paths
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  try {
    await load(values);
    dialog.close();
  } catch (e) {
    put("[role=alert]", e.message);
  }
};
$("#search").oninput = () => data && draw();
$("#copy").onclick = async () => {
  try {
    if (!(await confirmCurrent())) return;
    await navigator.clipboard.writeText(brief());
    put("#message", "Brief copied");
  } catch {
    put(
      "#message",
      "Clipboard unavailable. Use the Markdown preview or download.",
    );
  }
};
$("#download").onclick = async () => {
  if (!(await confirmCurrent())) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([brief()], { type: "text/markdown" }));
  a.download = "handoff-" + selected.id + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$("#refresh").onclick = () => load().catch((e) => put("#message", e.message));
$("#refresh").click();
$("#closeMap").onclick = () => $("#map").close();
$("#graph").onclick = async () => {
  $("#map").showModal();
  put("#coverage", "Indexing JS, TS, Python and Rust…");
  for (const id of ["#choices", "#links", "#network"]) put(id, "");
  const filter = $("#fileFilter");
  filter.disabled = true;
  filter.value = "";
  try {
    const { nodes, skipped, unresolved } = await request("/graph");
    put(
      "#coverage",
      nodes.length +
        " files · " +
        skipped +
        " skipped · " +
        unresolved +
        " unresolved · Static JS/TS, Python imports and Rust modules",
    );
    const index = new Map(nodes.map((n) => [n.path, n]));
    function choice(path) {
      const b = document.createElement("button");
      b.textContent = path;
      b.onclick = () => focusFile(index.get(path));
      return b;
    }
    function focusFile(n) {
      filter.value = "";
      put("#choices", "");
      put("#network", "");
      for (const [label, files] of [
        ["Used by →", n.usedBy],
        ["Selected", [n.path]],
        ["→ Imports", n.imports],
      ]) {
        const group = document.createElement("div"),
          title = document.createElement("h3");
        title.textContent = label;
        group.append(title);
        if (label === "Selected") {
          const s = document.createElement("strong");
          s.textContent = n.path;
          group.append(s);
        } else if (!files.length) group.append("None found");
        else for (const path of files) group.append(choice(path));
        $("#network").append(group);
      }
      put(
        "#links",
        n.decisions.length
          ? "Linked decisions · " + n.decisions.join(" · ")
          : "No linked decisions",
      );
    }
    filter.disabled = false;
    filter.oninput = () => {
      put("#choices", "");
      if (filter.value)
        for (const n of nodes
          .filter((n) =>
            n.path.toLowerCase().includes(filter.value.toLowerCase()),
          )
          .slice(0, 8))
          $("#choices").append(choice(n.path));
    };
    if (nodes.length)
      focusFile(
        index.get(selected?.refs[0]?.file) ??
          nodes.find((x) => x.imports.length) ??
          nodes[0],
      );
  } catch {
    put(
      "#coverage",
      "Index unavailable. Run npm ci in Klados and reopen this view.",
    );
  }
};
