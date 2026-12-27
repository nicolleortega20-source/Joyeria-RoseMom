/* RoseMom | Administration. Real authorization is enforced by Supabase RLS. */
(() => {
  "use strict";
  const api = window.RoseMom;
  const $ = id => document.getElementById(id);
  const views = ["initial", "setup", "login", "dashboard"];
  const size = 12;
  let client = null, products = [], page = 1, editing = null;
  let photo = null, previewURL = null, photoToken = 0, preparing = false;
  let busy = false, currentView = "initial";
  const dlg = $("product-dialog");
  const confirmDlg = $("confirm-dialog");
  const form = $("product-form");

  function view(name) {
    currentView = name;
    for (const id of views) $(id).hidden = id !== name;
    $("signout").hidden = name !== "dashboard" || api.mode !== "remote";
  }
  function tell(text, error = false) {
    $("feedback").textContent = text;
    $("feedback").className = "feedback " + (error ? "error" : "success");
    $("feedback").hidden = !text;
  }
  function formError(text) {
    $("form-error").textContent = text;
    $("form-error").hidden = !text;
  }
  function loginError(text) {
    $("login-error").textContent = text;
    $("login-error").hidden = !text;
  }
  function showSetup(text) {
    $("setup-message").textContent = text;
    view("setup");
  }
  function setupOptions(select, choices) {
    for (const [value, label] of Object.entries(choices)) select.add(new Option(label, value));
  }
  setupOptions($("category-filter"), api.categories);
  setupOptions($("product-category"), api.categories);
  setupOptions($("status-filter"), api.statuses);
  setupOptions($("product-status"), api.statuses);

  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  function action(label, onClick, className = "secondary") {
    const b = make("button", "button " + className, label);
    b.type = "button";
    b.disabled = busy;
    b.onclick = onClick;
    return b;
  }
  function updateStats() {
    $("stat-all").textContent = products.length;
    $("stat-published").textContent = products.filter(p => p.status === "published").length;
    $("stat-sold-out").textContent = products.filter(p => p.status === "sold_out").length;
    $("stat-hidden").textContent = products.filter(p => p.status === "hidden").length;
  }
  function rowFor(product) {
    const row = make("article", "item");
    const info = make("div", "item-product");
    const image = make("img");
    image.src = api.imageURL(product);
    image.alt = product.name;
    image.loading = "lazy";
    image.addEventListener("error", () => { image.src = "img/logo.png"; }, { once: true });
    const words = make("div", "item-info");
    words.append(make("p", "item-name", product.name), make("p", "item-category", api.categories[product.category]));
    info.append(image, words);
    const status = make("span", "status " + product.status, api.statuses[product.status]);
    const actions = make("div", "item-actions");
    actions.append(
      action("Editar", () => openEditor(product)),
      action(product.status === "hidden" ? "Publicar" : "Ocultar", () => toggle(product)),
      action("Eliminar", () => confirmDelete(product), "secondary delete")
    );
    row.append(info, make("p", "item-price", api.price(product.price)), status, actions);
    return row;
  }
  function render() {
    const q = api.normalize($("search").value.trim());
    const cat = $("category-filter").value, status = $("status-filter").value;
    const filtered = products.filter(p =>
      (!cat || p.category === cat) && (!status || p.status === status) &&
      (!q || api.normalize(p.name + " " + p.description).includes(q)));
    updateStats();
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / size));
    page = Math.min(Math.max(1, page), pages);
    $("result-count").textContent = total === 1 ? "1 artículo" : total + " artículos";
    $("items").replaceChildren(...filtered.slice((page - 1) * size, page * size).map(rowFor));
    $("empty").hidden = total !== 0;
    $("pagination").hidden = pages <= 1;
    $("page-label").textContent = "Página " + page + " de " + pages;
    $("previous").disabled = page <= 1;
    $("next").disabled = page >= pages;
    $("add").disabled = busy;
    $("refresh").disabled = busy;
    $("reset-demo").disabled = busy;
    $("signout").disabled = busy;
  }
  function setBusy(value) {
    busy = value;
    if (currentView === "dashboard") render();
  }
  function sortProducts() {
    products.sort((a,b) => a.position - b.position ||
      String(b.created_at).localeCompare(String(a.created_at)) || a.id.localeCompare(b.id));
  }
  function replaceProduct(p) {
    const index = products.findIndex(x => x.id === p.id);
    if (index === -1) products.push(p); else products[index] = p;
    sortProducts();
  }
  async function refresh(clearMessage = true) {
    if (busy) return;
    setBusy(true);
    if (clearMessage) tell("");
    try { products = await api.list(client); }
    catch (error) { tell("No se pudo cargar el catálogo: " + error.message, true); }
    finally { setBusy(false); }
  }
  function activateDashboard(email) {
    $("demo-banner").hidden = api.mode !== "demo";
    $("account").textContent = email || "";
    $("account").hidden = !email;
    view("dashboard");
    refresh();
  }
  async function authorized(session) {
    const allowed = api.unwrap(await client.rpc("rosemom_is_admin"));
    if (!allowed) {
      await client.auth.signOut();
      throw new Error("Esta cuenta no tiene autorización para administrar RoseMom. Contacta a la responsable del sitio.");
    }
    activateDashboard(session.user.email);
  }
  function clearSession() {
    products = [];
    busy = false;
    tell("");
    if (dlg.open) dlg.close();
    if (confirmDlg.open) confirmDlg.close();
    view("login");
  }
  async function init() {
    if (api.mode === "static") {
      showSetup("El catálogo público sigue disponible, pero el panel real requiere conectar Supabase. El modo de prueba solo se habilita en localhost.");
      return;
    }
    if (api.mode === "demo") {
      activateDashboard();
      return;
    }
    try {
      client = await api.connect(true);
      client.auth.onAuthStateChange(event => {
        if (event === "SIGNED_OUT") {
          // Do not await Supabase calls inside the Auth callback.
          setTimeout(clearSession, 0);
        }
      });
      const { session } = api.unwrap(await client.auth.getSession());
      if (session) {
        try { await authorized(session); }
        catch (error) { view("login"); loginError(error.message); }
      } else view("login");
    } catch (error) { showSetup(error.message); }
  }
  $("reload").onclick = () => location.reload();
  $("toggle-password").onclick = () => {
    const password = $("password");
    const button = $("toggle-password");
    const visible = password.type === "password";

    password.type = visible ? "text" : "password";
    button.setAttribute("aria-label", visible ? "Ocultar contraseña" : "Mostrar contraseña");
    button.setAttribute("aria-pressed", String(visible));

    $("eye-icon").innerHTML = visible
      ? '<path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.8"/><path d="M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1.2 0 2.3-.2 3.3-.6"/>'
      : '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
  };
  $("login-form").onsubmit = async event => {
    event.preventDefault();
    const button = $("login-form").querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "Iniciando sesión…";
    loginError("");
    try {
      const result = api.unwrap(await client.auth.signInWithPassword({
        email: $("email").value.trim(), password: $("password").value
      }));
      $("password").value = "";
      if (!result.session) throw new Error("No se pudo iniciar sesión.");
      await authorized(result.session);
    } catch (error) {
      view("login");
      loginError(error.message === "Invalid login credentials" ? "Correo o contraseña incorrectos." : error.message);
    } finally { button.disabled = false; button.textContent = "Iniciar sesión"; }
  };
  $("signout").onclick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      api.unwrap(await client.auth.signOut());
      clearSession();
      loginError("");
    } catch (error) { tell("No se pudo cerrar la sesión: " + error.message, true); }
    finally { setBusy(false); }
  };
  for (const id of ["search", "category-filter", "status-filter"]) {
    $(id).addEventListener("input", () => { page = 1; render(); });
  }
  $("previous").onclick = () => { page--; render(); };
  $("next").onclick = () => { page++; render(); };
  $("refresh").onclick = () => refresh();
  $("add").onclick = () => openEditor(null);

  function updatePhotoPreview(src) {
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = null;
    if (src instanceof Blob) {
      previewURL = URL.createObjectURL(src);
      $("photo-preview").src = previewURL;
    } else $("photo-preview").src = src;
  }
  function descriptionForStatus() {
    $("status-description").textContent = {
      published: "El artículo aparecerá en la página pública.",
      sold_out: "Seguirá visible en la página con una etiqueta de agotado.",
      hidden: "Se retira del catálogo público sin perder sus datos."
    }[$("product-status").value] || "";
  }
  $("product-status").onchange = descriptionForStatus;
  function openEditor(product) {
    if (busy) return;
    editing = product;
    photo = null;
    preparing = false;
    photoToken++;
    form.reset();
    formError("");
    $("dialog-title").textContent = product ? "Editar artículo" : "Nuevo artículo";
    $("product-name").value = product?.name || "";
    $("product-category").value = product?.category || $("category-filter").value || "aretes";
    $("product-price").value = product ? Number(product.price) : "";
    $("product-description").value = product?.description || "";
    $("product-status").value = product?.status || "published";
    updatePhotoPreview(product ? api.imageURL(product) : "img/logo.png");
    $("photo-hint").textContent = product ? "Conservar la actual o elegir otra fotografía." : "JPG, PNG o WEBP · hasta 15 MB";
    $("save-product").disabled = false;
    $("save-product").textContent = "Guardar artículo";
    descriptionForStatus();
    dlg.showModal();
  }
  $("photo").onchange = async () => {
    const file = $("photo").files[0];
    if (!file) return;
    const token = ++photoToken;
    preparing = true;
    $("save-product").disabled = true;
    $("photo-hint").textContent = "Preparando fotografía…";
    formError("");
    try {
      const prepared = await api.preparePhoto(file);
      if (token !== photoToken || !dlg.open) return;
      photo = prepared;
      updatePhotoPreview(photo);
      $("photo-hint").textContent = "Fotografía lista para guardar.";
    } catch (error) {
      if (token !== photoToken || !dlg.open) return;
      formError(error.message);
      $("photo").value = "";
      $("photo-hint").textContent = photo || editing ? "Se conservará la fotografía anterior." : "Selecciona una fotografía válida.";
    } finally {
      if (token === photoToken) { preparing = false; $("save-product").disabled = busy; }
    }
  };
  function closeEditor() { if (!busy) dlg.close(); }
  $("close-dialog").onclick = $("cancel-dialog").onclick = closeEditor;
  dlg.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dlg.addEventListener("close", () => {
    photoToken++;
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = null;
    $("photo-preview").src = "img/logo.png";
    photo = null;
    preparing = false;
    editing = null;
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || preparing) return;
    formError("");
    if (!editing && !photo) { formError("Selecciona una fotografía para el artículo."); return; }
    const old = editing;
    const fields = {
      name: $("product-name").value, category: $("product-category").value,
      price: $("product-price").value, description: $("product-description").value,
      status: $("product-status").value
    };
    setBusy(true);
    $("save-product").disabled = true;
    $("close-dialog").disabled = $("cancel-dialog").disabled = true;
    $("photo").disabled = true;
    $("save-product").textContent = "Guardando…";
    try {
      const record = await api.save(client, old, fields, photo);
      replaceProduct(record);
      dlg.close();
      if (!old) {
        $("search").value = "";
        $("category-filter").value = "";
        $("status-filter").value = "";
        page = 1;
      }
      tell(old ? "Artículo actualizado correctamente." : "Artículo agregado correctamente.");
    } catch (error) { formError("No se guardó el artículo: " + error.message); }
    finally {
      setBusy(false);
      $("save-product").disabled = false;
      $("close-dialog").disabled = $("cancel-dialog").disabled = false;
      $("photo").disabled = false;
      $("save-product").textContent = "Guardar artículo";
    }
  };
  async function toggle(product) {
    if (busy) return;
    const status = product.status === "hidden" ? "published" : "hidden";
    setBusy(true);
    try {
      replaceProduct(await api.changeStatus(client, product, status));
      tell(status === "hidden" ? "Artículo retirado del catálogo público." : "Artículo publicado nuevamente.");
    } catch (error) { tell("No se pudo cambiar el estado: " + error.message, true); }
    finally { setBusy(false); }
  }
  function confirm(title, message, label) {
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = label;
    confirmDlg.returnValue = "";
    confirmDlg.showModal();
    return new Promise(resolve => confirmDlg.addEventListener("close",
      () => resolve(confirmDlg.returnValue === "yes"), { once: true }));
  }
  $("confirm-cancel").onclick = () => confirmDlg.close("no");
  $("confirm-ok").onclick = () => confirmDlg.close("yes");
  async function confirmDelete(product) {
    if (busy || !await confirm("Eliminar artículo", '¿Eliminar "' + product.name + '" definitivamente? Si solo quieres retirarlo temporalmente, utiliza Ocultar.', "Eliminar")) return;
    setBusy(true);
    try {
      await api.remove(client, product);
      products = products.filter(p => p.id !== product.id);
      tell("Artículo eliminado correctamente.");
    } catch (error) { tell("No se pudo eliminar: " + error.message, true); }
    finally { setBusy(false); }
  }
  $("reset-demo").onclick = async () => {
    if (busy || !await confirm("Restaurar catálogo de prueba", "Se perderán únicamente los cambios de esta demo local. Se recuperarán los 120 productos originales.", "Restaurar demo")) return;
    setBusy(true);
    try {
      await api.resetDemo();
      products = await api.list(client);
      $("search").value = $("category-filter").value = $("status-filter").value = "";
      page = 1;
      tell("Catálogo de prueba restaurado.");
    } catch (error) { tell(error.message, true); }
    finally { setBusy(false); }
  };

  init();
})();