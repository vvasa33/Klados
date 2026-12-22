const $ = (s) => document.querySelector(s),
  put = (s, t) => ($(s).textContent = t);
let data, selected;
const form = $("form"),
  dialog = $("dialog");
async function load(body) {
  const r = await fetch("/state", {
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
    if (data.items.length) nav.textContent = "No matching handoffs";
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
  put("pre", x.brief);
  $("#refs").replaceChildren();
  for (const ref of x.refs) {
    const line = document.createElement("div"),
      status = document.createElement("span");
    line.textContent = ref.file;
    status.className = ref.status;
    status.textContent = ref.status;
    line.append(status);
    $("#refs").append(line);
  }
}
function openForm(x) {
  form.reset();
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
    await navigator.clipboard.writeText(selected.brief);
    put("#message", "Brief copied");
  } catch {
    put(
      "#message",
      "Clipboard unavailable. Use the Markdown preview or download.",
    );
  }
};
$("#download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([selected.brief], { type: "text/markdown" }),
  );
  a.download = "handoff-" + selected.id + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$("#refresh").onclick = () => load().catch((e) => put("#message", e.message));
$("#refresh").click();
