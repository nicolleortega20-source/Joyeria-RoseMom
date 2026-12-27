/* Renders the same public cards from the shared source of truth. */
(() => {
  "use strict";
  const data = window.RoseMom;
  const message = document.getElementById("catalog-message");
  const template = document.getElementById("product-template");
  let client, loading = false, rendered = false;
  function render(products) {
    for (const section of document.querySelectorAll(".seccion")) {
      const pieces = products.filter(p => p.category === section.id);
      const grid = section.querySelector(".grid");
      section.querySelector(".conteo").textContent = pieces.length + (pieces.length === 1 ? " pieza" : " piezas");
      const fragment = document.createDocumentFragment();
      for (const p of pieces) {
        const card = template.content.cloneNode(true);
        card.querySelector(".tag").textContent = p.category;
        card.querySelector(".sold-out").hidden = p.status !== "sold_out";
        const img = card.querySelector("img");
        img.src = data.imageURL(p);
        img.alt = p.name;
        img.addEventListener("error", () => { img.src = "img/logo.png"; }, { once: true });
        card.querySelector("h3").textContent = p.name;
        card.querySelector(".desc").textContent = p.description || "";
        card.querySelector(".precio").textContent = data.price(p.price);
        fragment.append(card);
      }
      if (!pieces.length) {
        const empty = document.createElement("p");
        empty.className = "catalog-empty";
        empty.textContent = "Próximamente más piezas de esta colección.";
        fragment.append(empty);
      }
      grid.replaceChildren(fragment);
    }
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      if (data.mode === "remote" && !client) client = await data.connect(false);
      render(await data.list(client, true));
      rendered = true;
      message.hidden = true;
    } catch (error) {
      console.error(error);
      message.hidden = false;
      message.textContent = rendered
        ? "No se pudo actualizar el catálogo. Los productos mostrados podrían estar desactualizados."
        : "No pudimos cargar el catálogo por ahora. Intenta nuevamente.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Reintentar";
      retry.onclick = refresh;
      message.append(" ", retry);
    } finally { loading = false; }
  }
  refresh();
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  if (data.mode === "demo" && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel("rosemom-local-changes");
    channel.onmessage = refresh;
  }
  if (data.mode === "remote") setInterval(() => { if (!document.hidden) refresh(); }, 60000);
})();
