/* RoseMom | Data access shared by the public catalog and the admin panel. */
(() => {
  "use strict";
  const config = window.ROSEMOM_CONFIG || {};
  const url = String(config.url || "").trim().replace(/\/+$/, "");
  const key = String(config.key || "").trim();
  const hasConfig = Boolean(url || key);
  const local = location.protocol === "file:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const categories = Object.freeze({
    aretes: "Aretes", collares: "Collares", pulseras: "Pulseras",
    anillos: "Anillos", conjuntos: "Conjuntos", tobilleras: "Tobilleras",
    religiosos: "Artículos religiosos"
  });
  const statuses = Object.freeze({ published: "Publicado", sold_out: "Agotado", hidden: "Oculto" });
  const formatter = new Intl.NumberFormat("es-MX", {
    style: "currency", currency: "MXN", minimumFractionDigits: 0, maximumFractionDigits: 2
  });
  const decimalFormatter = new Intl.NumberFormat("es-MX", {
    style: "currency", currency: "MXN", minimumFractionDigits: 2, maximumFractionDigits: 2
  });
  const price = value => {
    const amount = Number(value);
    return (Number.isInteger(amount) ? formatter : decimalFormatter).format(amount) + " MXN";
  };
  const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sort = (a, b) => a.position - b.position ||
    String(b.created_at).localeCompare(String(a.created_at)) || a.id.localeCompare(b.id);
  const mode = hasConfig ? "remote" : local ? "demo" : "static";
  const bucket = "rosemom-images";
  let dbPromise;
  let sdkPromise;
  const seed = () => window.ROSEMOM_SEED.map(p => ({ ...p }));
  const signal = () => {
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel("rosemom-local-changes");
      channel.postMessage("changed");
      channel.close();
    }
  };
  function imageURL(product) {
    const path = String(product.image_path || "");
    if (mode === "demo" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(path)) return path;
    if (/^imagenes2?\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(path) && !path.includes("..")) return path;
    if (mode === "remote" && /^uploads\/[0-9a-f-]+\.jpg$/.test(path)) {
      return url + "/storage/v1/object/public/" + bucket + "/" + path;
    }
    return "img/logo.png";
  }
  function checkConfig() {
    if (!url || !key || !/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(url)) {
      throw new Error("Revisa Project URL y Publishable key en js/config.js.");
    }
    if (key.startsWith("sb_secret_")) throw new Error("No uses una clave secreta. Utiliza la Publishable key.");
    // Older anon keys are JWTs. Refuse an accidentally supplied service-role JWT.
    if (key.split(".").length === 3) {
      try {
        const base64 = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const payload = JSON.parse(atob(base64));
        if (payload.role !== "anon") throw new Error("La clave no es una anon key pública.");
      } catch {
        throw new Error("Usa una Publishable key o la anon key pública, nunca service_role.");
      }
    } else if (!key.startsWith("sb_publishable_")) {
      throw new Error("La clave debe ser una Publishable key o una anon key.");
    }
  }
  function loadSDK() {
    if (window.supabase?.createClient) return Promise.resolve(window.supabase);
    if (!sdkPromise) sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
      script.async = true;
      const timer = setTimeout(() => {
        script.remove();
        reject(new Error("No se pudo cargar Supabase. Comprueba tu conexión a internet."));
      }, 15000);
      script.onload = () => {
        clearTimeout(timer);
        window.supabase?.createClient ? resolve(window.supabase) : reject(new Error("No se pudo iniciar Supabase."));
      };
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error("No se pudo cargar Supabase. Comprueba tu conexión a internet."));
      };
      document.head.append(script);
    }).catch(error => { sdkPromise = undefined; throw error; });
    return sdkPromise;
  }
  async function connect(admin = false) {
    checkConfig();
    const sdk = await loadSDK();
    return sdk.createClient(url, key, {
      auth: {
        persistSession: admin, autoRefreshToken: admin,
        detectSessionInUrl: false,
        storageKey: admin ? "rosemom-admin-session" : "rosemom-public-session"
      }
    });
  }
  function unwrap(result) {
    if (result.error) throw new Error(result.error.message || "No se pudo completar la operación.");
    return result.data;
  }

  function openDemo() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open("rosemom-demo-v2", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("products", { keyPath: "id" });
        for (const p of seed()) store.put(p);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("No se pudo abrir la demo local. Abre el proyecto desde localhost."));
      request.onblocked = () => reject(new Error("Cierra las otras pestañas de RoseMom y vuelve a intentar."));
    }).catch(error => { dbPromise = undefined; throw error; });
    return dbPromise;
  }
  async function demoTransaction(action, write = false) {
    const db = await openDemo();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("products", write ? "readwrite" : "readonly");
      let request;
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(new Error("No se pudo guardar o leer la demo local."));
      try { request = action(tx.objectStore("products")); } catch (error) { tx.abort(); reject(error); }
    });
  }

  async function list(client, publicOnly = false) {
    let result;
    if (mode === "demo") result = await demoTransaction(store => store.getAll());
    else if (mode === "static") result = seed();
    else {
      result = [];
      // Paginación para que el catálogo pueda crecer más allá de 1,000 productos.
      const size = 200;
      for (let start = 0; ; start += size) {
        let query = client.from("rosemom_products").select("*");
        if (publicOnly) query = query.in("status", ["published", "sold_out"]);
        const page = unwrap(await query.order("position").order("created_at", { ascending: false })
          .order("id").range(start, start + size - 1));
        result.push(...page);
        if (page.length < size) break;
      }
    }
    if (publicOnly) result = result.filter(p => p.status !== "hidden");
    return result.sort(sort);
  }
  async function blobAsDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("No se pudo leer la fotografía."));
      reader.readAsDataURL(blob);
    });
  }
  async function preparePhoto(file) {
    if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Selecciona una fotografía JPG, PNG o WEBP.");
    }
    if (file.size > 15 * 1024 * 1024) throw new Error("La fotografía supera los 15 MB.");
    const objectURL = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = objectURL;
      await image.decode();
      const max = 1600;
      const ratio = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
      if (!blob || blob.size > 5 * 1024 * 1024) throw new Error("No se pudo comprimir la fotografía a menos de 5 MB.");
      return blob;
    } catch (error) {
      throw new Error(error.message === "No se pudo comprimir la fotografía a menos de 5 MB."
        ? error.message : "No se pudo abrir esa fotografía. Intenta con una imagen diferente.");
    } finally { URL.revokeObjectURL(objectURL); }
  }

  async function save(client, old, fields, photo) {
    const name = fields.name.trim(), description = fields.description.trim();
    const number = Number(fields.price);
    if (!name || name.length > 180 || description.length > 1500 ||
        !Object.hasOwn(categories, fields.category) || !Object.hasOwn(statuses, fields.status) ||
        fields.price === "" || !Number.isFinite(number) || number < 0 || number > 999999.99) {
      throw new Error("Revisa los datos obligatorios y el precio.");
    }
    let image_path = old?.image_path;
    if (photo) {
      if (mode === "demo") image_path = await blobAsDataURL(photo);
      else if (mode === "remote") {
        image_path = "uploads/" + crypto.randomUUID() + ".jpg";
        unwrap(await client.storage.from(bucket).upload(image_path, photo, {
          contentType: "image/jpeg", upsert: false, cacheControl: "31536000"
        }));
      }
    }
    if (!image_path) throw new Error("Agrega una fotografía del artículo.");
    const values = { name, description, category: fields.category,
      price: Math.round(number * 100) / 100, status: fields.status, image_path };
    if (mode === "demo") {
      const row = { id: old?.id || crypto.randomUUID(), position: old?.position ?? 0,
        created_at: old?.created_at || new Date().toISOString(), ...values };
      await demoTransaction(store => store.put(row), true);
      signal();
      return row;
    }
    if (mode !== "remote") throw new Error("Configura Supabase para administrar el catálogo.");
    // .single() also prevents treating a blocked or empty update as a success.
    const query = old ? client.from("rosemom_products").update(values).eq("id", old.id)
      : client.from("rosemom_products").insert(values);
    return unwrap(await query.select().single());
  }
  async function changeStatus(client, product, status) {
    if (!Object.hasOwn(statuses, status)) throw new Error("Estado inválido.");
    if (mode === "demo") {
      const row = { ...product, status };
      await demoTransaction(store => store.put(row), true);
      signal();
      return row;
    }
    if (mode !== "remote") throw new Error("Configura Supabase primero.");
    return unwrap(await client.from("rosemom_products").update({ status })
      .eq("id", product.id).select().single());
  }
  async function remove(client, product) {
    if (mode === "demo") {
      await demoTransaction(store => store.delete(product.id), true);
      signal();
      return;
    }
    if (mode !== "remote") throw new Error("Configura Supabase primero.");
    // Images are kept intentionally; no destructive deletion from storage.
    unwrap(await client.from("rosemom_products").delete().eq("id", product.id).select("id").single());
  }
  async function resetDemo() {
    if (mode !== "demo") throw new Error("Esta opción solo existe en la demo.");
    await demoTransaction(store => {
      const request = store.clear();
      for (const p of seed()) store.put(p);
      return request;
    }, true);
    signal();
  }

  window.RoseMom = Object.freeze({ mode, categories, statuses, price, normalize,
    imageURL, connect, unwrap, list, save, changeStatus, remove, resetDemo, preparePhoto });
})();
