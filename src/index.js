/**
 * R2 文件分享云盘 V5.4 - 通透玻璃 & 柔和交互版
 * 1. 优化蒙版为超强模糊+高透明，视觉更通透
 * 2. 加入微缩放过渡，消除切换的生硬感
 * 3. 优化设置面板布局
 */

// 开源版：请在 Cloudflare Worker Secrets 中配置 ADMIN_PASS，切勿把真实密码提交到代码仓库。
const CONFIG = {
  TITLE: "R2 文件分享云盘",
  // 这是后台登录入口路径，不是密码；可按需修改。
  ADMIN_PATH: "admin-login"
};

// 使用 HMAC 签名登录会话，避免把后台密码本身写入浏览器 Cookie。
async function createSessionToken(secret) {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const payload = String(expiresAt);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))
  );
  const signatureText = btoa(String.fromCharCode(...signature))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.${signatureText}`;
}

async function verifySessionToken(token, secret) {
  if (!token || !secret) return false;
  const [expiresAtText, signatureText, extra] = token.split(".");
  if (!expiresAtText || !signatureText || extra !== undefined) return false;

  const expiresAt = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return false;

  try {
    const base64 = signatureText.replace(/-/g, "+").replace(/_/g, "/")
      + "=".repeat((4 - signatureText.length % 4) % 4);
    const binary = atob(base64);
    const signature = Uint8Array.from(binary, char => char.charCodeAt(0));
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      "HMAC", key, signature, new TextEncoder().encode(expiresAtText)
    );
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const cookie = request.headers.get("Cookie") || "";
    const adminPass = env.ADMIN_PASS;
    const authCookie = cookie.split(";").map(part => part.trim())
      .find(part => part.startsWith("auth="));
    const authToken = authCookie ? authCookie.slice("auth=".length) : "";
    const isLogin = adminPass
      ? await verifySessionToken(authToken, adminPass)
      : false;

    if (pathname === "/") return this.renderIndex();
    if (pathname === "/" + CONFIG.ADMIN_PATH || pathname === "/" + CONFIG.ADMIN_PATH + "/") {
      if (!adminPass) {
        return new Response("后台尚未配置，请先在 Cloudflare Worker Secrets 中设置 ADMIN_PASS。", { status: 503 });
      }
      if (isLogin) return Response.redirect(url.origin + "/dashboard", 302);
      return this.renderLoginPage();
    }
    if (pathname === "/api/login" && request.method === "POST") {
      if (!adminPass) {
        return Response.json({ ok: false, error: "ADMIN_PASS 未配置" }, { status: 503 });
      }
      const { pass } = await request.json();
      if (pass === adminPass) {
        const token = await createSessionToken(adminPass);
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "Set-Cookie": `auth=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`,
            "Content-Type": "application/json",
            "Cache-Control": "no-store"
          }
        });
      }
      return Response.json({ ok: false }, { status: 403 });
    }
    if (pathname === "/dashboard") {
      if (!isLogin) return Response.redirect(url.origin + "/" + CONFIG.ADMIN_PATH, 302);
      return this.renderDashboard();
    }
    if (isLogin) {
      if (pathname === "/api/list") return this.handleList(env);
      if (pathname === "/api/upload") return this.handleUpload(request, env);
      if (pathname === "/api/delete") return this.handleDelete(request, env);
      if (pathname === "/api/update") return this.handleUpdate(request, env);
    }
    if (pathname.startsWith("/v/")) return this.renderDownloadPage(pathname, env);
    if (pathname.startsWith("/raw/")) return this.handleRawDownload(request, env);
    return new Response("Not Found", { status: 404 });
  },

  async handleList(env) {
    const list = await env.BUCKET.list();
    const objects = await Promise.all(list.objects.map(async o => {
      const h = await env.BUCKET.head(o.key);
      return {
        key: btoa(encodeURIComponent(o.key)), 
        name: h.customMetadata?.originalName || o.key,
        size: o.size,
        uploaded: o.uploaded,
        pass: h.customMetadata?.sharePass || "",
        exp: h.customMetadata?.expireTime || "0"
      };
    }));
    return Response.json(objects);
  },

  async handleUpload(request, env) {
    const fd = await request.formData();
    const file = fd.get("file");
    const key = "f-" + Math.random().toString(36).slice(-6) + "-" + Date.now();
    await env.BUCKET.put(key, file.stream(), {
      customMetadata: {
        originalName: file.name,
        sharePass: fd.get("share_pass") || "",
        expireTime: fd.get("expiry") === "0" ? "0" : (Date.now() + parseInt(fd.get("expiry")) * 86400000).toString()
      }
    });
    return Response.json({ ok: true });
  },

  async handleRawDownload(request, env) {
    const url = new URL(request.url);
    const key = decodeURIComponent(url.pathname.substring(5));
    const pass = url.searchParams.get("p") || "";
    const obj = await env.BUCKET.get(key);
    if (!obj) return new Response("404 Not Found", { status: 404 });
    const meta = obj.customMetadata || {};
    if (meta.sharePass && meta.sharePass.trim() !== "" && meta.sharePass !== pass) {
      return new Response("提取码错误", { status: 403 });
    }
    return new Response(obj.body, {
      headers: {
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(meta.originalName || "file"),
        "Content-Type": "application/octet-stream"
      }
    });
  },

  async handleUpdate(request, env) {
    const { key_b64, sharePass, expiryDay } = await request.json();
    const key = decodeURIComponent(atob(key_b64));
    const obj = await env.BUCKET.get(key);
    const meta = obj.customMetadata || {};
    let newExp = meta.expireTime;
    if (expiryDay !== "keep") {
      newExp = expiryDay === "0" ? "0" : (Date.now() + parseInt(expiryDay) * 86400000).toString();
    }
    await env.BUCKET.put(key, obj.body, {
      customMetadata: { ...meta, sharePass, expireTime: newExp }
    });
    return Response.json({ ok: true });
  },

  async handleDelete(request, env) {
    const { key_b64 } = await request.json();
    const key = decodeURIComponent(atob(key_b64));
    await env.BUCKET.delete(key);
    return Response.json({ ok: true });
  },

  renderIndex() {
    return new Response(this.htmlTemplate('<h1>404</h1><p class="info">这里什么都没有喵~</p>'), { headers: { "Content-Type": "text/html;charset=utf-8" } });
  },

  renderLoginPage() {
    return new Response(this.htmlTemplate(`
      <div class="login-container glass">
        <h2>登录控制台</h2>
        <input type="password" id="p" class="input-pink" placeholder="Password" autocomplete="current-password">
        <button onclick="login()" class="btn-pink">验证身份</button>
      </div>
      <script>
        async function login(){
          const r = await fetch("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pass: document.getElementById("p").value })
          });
          if (r.ok) location.href = "/dashboard";
          else alert("密码错误");
        }
        document.getElementById("p").addEventListener("keydown", e => {
          if (e.key === "Enter") login();
        });
      </script>
    `), { headers: { "Content-Type": "text/html;charset=utf-8" } });
  },

  renderDashboard() {
    return new Response(this.htmlTemplate(`
      <div class="dash-container glass">
        <div class="dash-header"><h3>📂 管理中心</h3><button onclick="toggleUpload()" class="btn-outline">＋ 上传文件</button></div>
        <div id="upload_zone" class="upload-area" style="display:none">
          <input type="file" id="f_input">
          <div class="setting-grid">
            <input type="text" id="s_pass" placeholder="设置提取码" class="input-sm">
            <select id="exp" class="input-sm">
              <option value="0">永久有效</option><option value="1">1天</option><option value="7">7天</option>
            </select>
          </div>
          <button onclick="upload()" id="up_btn" class="btn-pink" style="margin-top:15px">开始上传</button>
          <div id="pb" style="display:none;margin-top:10px"><div class="progress-bar"><div id="pi"></div></div></div>
        </div>
        <input type="text" id="search" class="search-input" placeholder="🔍 搜索文件名..." oninput="renderList()">
        <div id="list" class="list-area">正在读取存储数据...</div>
      </div>

      <div id="edit_modal" class="modal" style="display:none">
        <div class="modal-content glass">
          <h4 style="margin:0 0 20px 0; color:var(--pink); text-align:center;">文件安全设置</h4>
          <input type="hidden" id="edit_key_b64">
          <label class="label-hint">修改提取码：</label>
          <input type="text" id="edit_pass" class="input-pink" placeholder="留空即为公开分享">
          <label class="label-hint" style="margin-top:15px">调整时效性：</label>
          <select id="edit_exp" class="input-pink">
            <option value="keep">保持当前设置</option><option value="0">改为永久有效</option><option value="1">重置为1天</option><option value="7">重置为7天</option>
          </select>
          <div style="display:flex;gap:15px;margin-top:30px">
            <button onclick="saveEdit()" class="btn-pink">保存更改</button>
            <button onclick="closeEdit()" class="btn-outline" style="width:100%">返回</button>
          </div>
        </div>
      </div>

      <script>
        let rawData=[];
        function toggleUpload(){const z=document.getElementById("upload_zone");z.style.display=z.style.display==="none"?"block":"none"}
        async function loadList(){try{const r=await fetch("/api/list");rawData=await r.json();renderList()}catch(e){document.getElementById("list").innerHTML="加载失败"}}
        
        function renderList(){
          const q=document.getElementById("search").value.toLowerCase();
          const el=document.getElementById("list");
          el.innerHTML = "";
          rawData.filter(f=>f.name.toLowerCase().includes(q)).sort((a,b)=>b.uploaded-a.uploaded).forEach(f => {
            const item = document.createElement('div');
            item.className = 'file-item';
            const sizeMB = (f.size/1024/1024).toFixed(2);
            const expStr = f.exp==='0'?'永久':new Date(parseInt(f.exp)).toLocaleDateString();
            
            item.innerHTML = \`
              <div style="flex:1;overflow:hidden;margin-right:10px">
                <div class="file-name">\${f.name}</div>
                <div class="info">\${sizeMB}MB | \${f.pass?"🔑 有密":"🔓 公开"} | \${expStr}</div>
              </div>
              <div class="file-ops">
                <button class="btn-sm js-copy" data-key-b64="\${f.key}">分享</button>
                <button class="btn-sm js-edit" data-key-b64="\${f.key}" data-pass="\${f.pass}">设置</button>
                <button class="btn-sm btn-del js-del" data-key-b64="\${f.key}">删</button>
              </div>\`;
            el.appendChild(item);
          });
        }

        document.addEventListener('click', async e => {
          const t = e.target;
          const key_b64 = t.dataset.keyB64;
          if(!key_b64) return;

          if(t.classList.contains('js-copy')){
            const key = decodeURIComponent(atob(key_b64));
            const url = location.origin + "/v/" + encodeURIComponent(key);
            navigator.clipboard.writeText(url); alert("链接已复制");
          }
          if(t.classList.contains('js-edit')){
            document.getElementById("edit_key_b64").value = key_b64;
            document.getElementById("edit_pass").value = t.dataset.pass || "";
            const modal = document.getElementById("edit_modal");
            modal.style.display = "flex";
            setTimeout(() => modal.classList.add("show"), 10); // 触发过渡
          }
          if(t.classList.contains('js-del')){
            if(confirm("确定要彻底删除该文件吗？")){
              await fetch("/api/delete",{method:"POST",body:JSON.stringify({key_b64})});
              loadList();
            }
          }
        });

        function closeEdit(){
          const modal = document.getElementById("edit_modal");
          modal.classList.remove("show");
          setTimeout(() => modal.style.display = "none", 200);
        }
        async function saveEdit(){
          const key_b64=document.getElementById("edit_key_b64").value;
          const sharePass=document.getElementById("edit_pass").value;
          const expiryDay=document.getElementById("edit_exp").value;
          await fetch("/api/update",{method:"POST",body:JSON.stringify({key_b64, sharePass, expiryDay})});
          closeEdit(); loadList();
        }
        async function upload(){
          const f=document.getElementById("f_input").files[0]; if(!f)return;
          const fd=new FormData(); fd.append("file",f); fd.append("share_pass",document.getElementById("s_pass").value); fd.append("expiry",document.getElementById("exp").value);
          document.getElementById("pb").style.display="block";
          const xhr=new XMLHttpRequest(); xhr.open("POST","/api/upload",true);
          xhr.upload.onprogress=e=>{document.getElementById("pi").style.width=(e.loaded/e.total*100)+"%"};
          xhr.onload=()=>location.reload(); xhr.send(fd);
        }
        loadList();
      </script>
    `), { headers: { "Content-Type": "text/html;charset=utf-8" } });
  },

  async renderDownloadPage(pathname, env) {
    const key = decodeURIComponent(pathname.substring(3));
    const obj = await env.BUCKET.head(key);
    if (!obj) return new Response("文件不存在", { status: 404 });
    const meta = obj.customMetadata || {};
    const hasPass = !!(meta.sharePass && meta.sharePass.trim() !== "");
    
    let html = this.htmlTemplate(`
      <div class="card glass animate__animated animate__zoomIn">
        <div style="font-size:3.5rem">🎁</div>
        <h3 id="fname" style="word-break:break-all;margin:15px 0">加载中...</h3>
        <p class="info">文件大小: [FS] MB</p>
        <div id="pass_area"></div>
        <button id="dl_btn" class="btn-pink" style="margin-top:20px">立即领取文件</button>
      </div>
      <script>
        (function(){
          const fileName = [FN];
          const key = [KY];
          const hasPass = [HP];
          document.getElementById('fname').innerText = fileName;
          if(hasPass) document.getElementById('pass_area').innerHTML = '<input type="text" id="p" class="input-pink" placeholder="请输入提取码" style="margin-top:10px">';
          document.getElementById('dl_btn').onclick = function() {
            const p = hasPass ? document.getElementById('p').value : '';
            location.href = '/raw/' + encodeURIComponent(key) + '?p=' + encodeURIComponent(p);
          };
        })();
      </script>
    `)
    .replace('[FS]', (obj.size/1024/1024).toFixed(2))
    .replace('[FN]', JSON.stringify(meta.originalName || "未知文件"))
    .replace('[KY]', JSON.stringify(key))
    .replace('[HP]', hasPass.toString());
    
    return new Response(html, { headers: { "Content-Type": "text/html;charset=utf-8" } });
  },

  htmlTemplate(content) {
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${CONFIG.TITLE}</title>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css"/>
    <style>
      :root { --pink: #ffb3d1; --text: #555; }
      body { background: #fff7fb; margin: 0; display: flex; justify-content: center; align-items: center; min-height: 100vh; font-family: -apple-system, system-ui, sans-serif; color: var(--text); }
      .glass { background: rgba(255, 255, 255, 0.8); backdrop-filter: blur(25px); border-radius: 30px; border: 1px solid rgba(255,255,255,0.3); box-shadow: 0 20px 50px rgba(0,0,0,0.1); }
      .card { padding: 50px; text-align: center; width: 350px; }
      .login-container {
        width: min(90vw, 380px);
        box-sizing: border-box;
        padding: 38px;
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 18px;
      }
      .login-container h2 {
        margin: 0 0 4px;
        text-align: center;
        color: #555;
        font-size: 1.5rem;
      }
      .login-container .btn-pink { margin-top: 2px; }
      .dash-container { width: 95%; max-width: 650px; padding: 30px; height: 85vh; display: flex; flex-direction: column; }
      .dash-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid var(--pink); margin-bottom: 20px; padding-bottom: 15px; }
      .upload-area { background: rgba(255,255,255,0.4); padding: 25px; border-radius: 20px; border: 2px dashed var(--pink); margin-bottom: 25px; }
      .search-input { width: 100%; padding: 14px; border-radius: 15px; border: 1px solid rgba(0,0,0,0.05); margin-bottom: 20px; outline: none; background: rgba(255,255,255,0.5); }
      .list-area { flex: 1; overflow-y: auto; padding-right: 8px; }
      .file-item { display: flex; justify-content: space-between; align-items: center; padding: 15px; background: rgba(255,255,255,0.5); border-radius: 20px; margin-bottom: 12px; transition: 0.2s; }
      .file-item:hover { background: #fff; transform: translateY(-2px); border-color: var(--pink); box-shadow: 0 10px 20px rgba(255,179,209,0.2); }
      .file-name { font-weight: bold; font-size: 1rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #444; }
      .info { font-size: 0.85rem; color: #999; margin-top: 5px; }
      .btn-pink { background: var(--pink); color: white; border: none; padding: 14px; border-radius: 15px; cursor: pointer; width: 100%; font-weight: bold; transition: 0.2s; font-size: 1rem; }
      .btn-pink:hover { background: #ff99c0; box-shadow: 0 6px 15px rgba(255,179,209,0.3); }
      .btn-outline { background: white; border: 2px solid var(--pink); color: var(--pink); padding: 10px 20px; border-radius: 15px; cursor: pointer; font-weight: bold; transition: 0.2s; }
      .btn-outline:hover { background: var(--pink); color: white; }
      .btn-sm { padding: 8px 15px; border-radius: 12px; border: 1.5px solid var(--pink); background: white; color: var(--pink); cursor: pointer; font-size: 0.85rem; font-weight: bold; }
      .btn-del { border-color: #ffbaba; color: #ff8e8e; }
      .input-pink, .input-sm { border: 2px solid var(--pink); border-radius: 15px; padding: 14px; outline: none; background: white; width: 100%; box-sizing: border-box; transition: 0.2s; }
      .label-hint { font-size: 0.85rem; color: #888; margin-bottom: 8px; display: block; text-align: left; padding-left: 5px; font-weight: 500; }
      .setting-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-top: 15px; }
      .progress-bar { background: #eee; height: 10px; border-radius: 5px; overflow: hidden; }
      #pi { background: var(--pink); width: 0%; height: 100%; transition: 0.3s; }
      
      /* 核心修改：蒙版与过渡 */
      .modal { 
        position: fixed; top: 0; left: 0; width: 100%; height: 100%; 
        background: rgba(255, 255, 255, 0.2); /* 几乎透明的蒙版 */
        display: none; justify-content: center; align-items: center; z-index: 100; 
        backdrop-filter: blur(0px); transition: backdrop-filter 0.2s ease; 
      }
      .modal.show { backdrop-filter: blur(25px); }
      .modal-content { 
        padding: 40px; width: 330px; display: flex; flex-direction: column; border-radius: 30px; 
        transform: scale(0.9); opacity: 0; transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .modal.show .modal-content { transform: scale(1); opacity: 1; }
      
      select { 
        appearance: none; background-color: white; 
        background-image: url('data:image/svg+xml;charset=US-ASCII,<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="%23ffb3d1" d="M7 10l5 5 5-5z"/></svg>'); 
        background-repeat: no-repeat; background-position: right 15px center; 
        background-size: 20px; cursor: pointer; border: 2px solid var(--pink);
      }
    </style></head><body>${content}</body></html>`;
  }
};
