import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DEFAULT_SUPABASE_URL="https://qeanytjjqqzsmlhabonk.supabase.co";
const DEFAULT_SUPABASE_KEY="sb_publishable__j1eLaQLD9L4tuncbbAyOA_UX4HLXnO";
const CONFIG_KEY="ai_hub_public_config";
const CONVERSATION_KEY="ai_hub_active_conversation";
const EMAIL_KEY="ai_hub_remembered_email";
let supabase=null,currentSession=null,requestHistory=[],activeChart="requests",activeConversationId=null;
let recoveryMode=false;
let recoveryListenerRegistered=false;

const $=id=>document.getElementById(id);
const getConfig=()=>{try{localStorage.setItem(CONFIG_KEY,JSON.stringify({url:DEFAULT_SUPABASE_URL,key:DEFAULT_SUPABASE_KEY}))}catch{}return{url:DEFAULT_SUPABASE_URL,key:DEFAULT_SUPABASE_KEY}};
const getEdgeFunctionUrl=()=>getConfig().url+"/functions/v1/ai-hub";
function initializeSupabase(){const config=getConfig();if(!config.key){supabase=null;return false}supabase=createClient(config.url,config.key);return true}

const titles={dashboard:"Resumen",playground:"Playground",providers:"Proveedores de IA",apiKeys:"Claves API",logs:"Registro de solicitudes",plans:"Planes",settings:"Ajustes"};
function navigate(page){if(!titles[page])return;document.querySelectorAll(".page").forEach(el=>el.classList.add("hidden"));const target=$(page);if(!target)return;target.classList.remove("hidden");document.querySelectorAll(".nav-item").forEach(el=>el.classList.toggle("active",el.dataset.page===page));$("breadcrumb").textContent=titles[page];$("sidebar").classList.remove("mobile-open");if(page==="dashboard")requestAnimationFrame(drawChart);if(page==="apiKeys")loadApiKeys();window.scrollTo({top:0,behavior:"smooth"})}
document.querySelectorAll(".nav-item").forEach(el=>el.addEventListener("click",()=>navigate(el.dataset.page)));
document.querySelectorAll("[data-go]").forEach(el=>el.addEventListener("click",()=>navigate(el.dataset.go)));
$("collapseSidebar").addEventListener("click",()=>$("sidebar").classList.toggle("collapsed"));
$("mobileMenu").addEventListener("click",()=>$("sidebar").classList.toggle("mobile-open"));
document.addEventListener("click",event=>{if(window.innerWidth<=760&&!$("sidebar").contains(event.target)&&!$("mobileMenu").contains(event.target))$("sidebar").classList.remove("mobile-open")});
$("helpButton").addEventListener("click",()=>window.open("https://supabase.com/docs","_blank","noopener,noreferrer"));
$("currentDate").textContent=new Intl.DateTimeFormat("es-EC",{dateStyle:"medium"}).format(new Date());

function setAuthTab(tab){const signup=tab==="signup";$("loginForm").classList.toggle("hidden",signup);$("signupForm").classList.toggle("hidden",!signup);document.querySelectorAll(".auth-tab").forEach(el=>el.classList.toggle("active",el.dataset.authTab===tab));$("authHeading").textContent=signup?"Crear cuenta":"Inicia sesión";$("authSubtitle").textContent=signup?"Regístrate para crear tu espacio de trabajo de AI HUB.":"Accede a tu espacio de trabajo de AI HUB.";$("authMessage").textContent=""}
document.querySelectorAll("[data-auth-tab]").forEach(el=>el.addEventListener("click",()=>{$("authPanel").classList.add("auth-mode");setAuthTab(el.dataset.authTab);$("authPanel").scrollTo({top:0,behavior:"smooth"})}));
function showAuth(message="",tab){$("authPanel").classList.remove("hidden");$("authPanel").classList.remove("auth-mode");setAuthTab(tab||"login");$("authTabs").classList.remove("hidden");$("authMessage").textContent=message}
function hideAuth(){$("authPanel").classList.add("hidden");$("authPanel").classList.remove("auth-mode")}
function updateUser(session){const email=session.user.email||"Cuenta";$("userAvatar").textContent=email.slice(0,1).toUpperCase();$("userAvatar").title=email;$("profileEmail").textContent=email}
let authListenerRegistered=false;

// Initialize before registering UI handlers so mobile browsers cannot race auth setup.
initializeSupabase();
async function checkSession(){if(!initializeSupabase()){showAuth("No se pudo inicializar el servicio de acceso. Recarga la página o contacta con soporte.","login");return}try{const{data:{session},error}=await supabase.auth.getSession();if(error)throw error;currentSession=session;if(session){activeConversationId=localStorage.getItem(CONVERSATION_KEY+":"+session.user.id)||null;hideAuth();updateUser(session)}else showAuth("Inicia sesión o crea una cuenta para continuar.","login");if(!authListenerRegistered){authListenerRegistered=true;supabase.auth.onAuthStateChange((_event,next)=>{currentSession=next;if(next){activeConversationId=localStorage.getItem(CONVERSATION_KEY+":"+next.user.id)||null;hideAuth();updateUser(next)}else showAuth("Tu sesión está cerrada.","login")})}}catch(error){showAuth("No se pudo conectar con el servicio de acceso: "+error.message,"login")}}
$("togglePassword").addEventListener("click",()=>{const input=$("password");const visible=input.type==="password";input.type=visible?"text":"password";$("togglePassword").textContent=visible?"Ocultar":"Mostrar"});
const remembered=localStorage.getItem(EMAIL_KEY);if(remembered){$("email").value=remembered;$("rememberEmail").checked=true}
$("loginForm").addEventListener("submit",async event=>{event.preventDefault();if(!supabase){showAuth("El servicio de acceso no está disponible.","login");return}const email=$("email").value.trim(),password=$("password").value,button=event.submitter||$("loginForm").querySelector("button[type=submit]");button.disabled=true;button.querySelector("span").textContent="Verificando...";$("authMessage").textContent="";try{if($("rememberEmail").checked)localStorage.setItem(EMAIL_KEY,email);else localStorage.removeItem(EMAIL_KEY);const{data,error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;currentSession=data.session;updateUser(data.session);hideAuth()}catch(error){$("authMessage").textContent=error.message||"No se pudo iniciar sesión."}finally{button.disabled=false;button.querySelector("span").textContent="Entrar al workspace"}});
$("signupForm").addEventListener("submit",async event=>{event.preventDefault();if(!supabase){showAuth("El servicio de acceso no está disponible.","signup");return}const email=$("signupEmail").value.trim(),password=$("signupPassword").value,button=event.submitter||$("signupForm").querySelector("button[type=submit]");button.disabled=true;button.querySelector("span").textContent="Creando cuenta...";$("authMessage").textContent="";try{const{data,error}=await supabase.auth.signUp({email,password});if(error)throw error;if(data.session){currentSession=data.session;updateUser(data.session);hideAuth()}else{$("authMessage").textContent="Cuenta creada. Revisa tu correo para confirmar la dirección y luego inicia sesión.";setAuthTab("login")}}catch(error){$("authMessage").textContent=error.message||"No se pudo crear la cuenta."}finally{button.disabled=false;button.querySelector("span").textContent="Crear cuenta"}});
$("toggleSignupPassword").addEventListener("click",()=>{const input=$("signupPassword"),visible=input.type==="password";input.type=visible?"text":"password";$("toggleSignupPassword").textContent=visible?"Ocultar":"Mostrar"});
$("forgotPassword").addEventListener("click",async()=>{if(!supabase){$("authMessage").textContent="El servicio de acceso no está disponible.";return}const email=$("email").value.trim();if(!email){$("authMessage").textContent="Escribe tu correo electrónico para recibir el enlace de recuperación.";return}try{const{error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname});if(error)throw error;$("authMessage").textContent="Si la cuenta existe, recibirás un correo para restablecer la contraseña."}catch(error){$("authMessage").textContent=error.message}});
$("logoutBtn").addEventListener("click",async()=>{if(!supabase)return;const{error}=await supabase.auth.signOut();if(error){showAuth(error.message);return}currentSession=null;showAuth("Sesión cerrada.","login")});


async function callKeyManagement(payload){
  if(!supabase||!currentSession)throw new Error("Inicia sesión para administrar tus API Keys.");
  const {data:{session},error}=await supabase.auth.getSession();if(error||!session)throw new Error("Tu sesión ha expirado.");
  const response=await fetch(getEdgeFunctionUrl(),{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token,"apikey":getConfig().key},body:JSON.stringify(payload)});
  const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"No se pudo completar la operación.");return result;
}
function renderApiKeys(keys){
  const host=$("apiKeysList");host.replaceChildren();
  if(!keys.length){const p=document.createElement("p");p.className="empty-table";p.textContent="Todavía no has creado ninguna API Key.";host.append(p);return}
  keys.forEach(item=>{
    const row=document.createElement("div");row.className="api-key-row";
    const info=document.createElement("div");info.className="api-key-info";
    const name=document.createElement("b");name.textContent=item.name;
    const meta=document.createElement("small");meta.textContent=item.key_prefix+"••••  ·  Creada "+new Date(item.created_at).toLocaleDateString();
    const usage=document.createElement("small");const used=item.quota_date===new Date().toISOString().slice(0,10)?item.requests_today:0;usage.textContent=used+" / 100 solicitudes hoy"+(item.last_used_at?" · Último uso "+new Date(item.last_used_at).toLocaleString():"");
    info.append(name,meta,usage);
    const actions=document.createElement("div");actions.className="api-key-actions";
    const state=document.createElement("span");state.className="api-key-state "+(item.revoked_at?"revoked":"active");state.textContent=item.revoked_at?"REVOCADA":"ACTIVA";actions.append(state);
    if(!item.revoked_at){const revoke=document.createElement("button");revoke.className="secondary-btn revoke-key-btn";revoke.type="button";revoke.textContent="Revocar";revoke.addEventListener("click",async()=>{if(!(await askConfirm("¿Revocar esta API Key?","Las aplicaciones que la usan dejarán de funcionar.")))return;revoke.disabled=true;try{await callKeyManagement({action:"keys.revoke",id:item.id});await loadApiKeys()}catch(e){toast(e.message)}finally{revoke.disabled=false}});actions.append(revoke)}
    row.append(info,actions);host.append(row);
  });
}
async function loadApiKeys(){
  const host=$("apiKeysList");if(!host)return;host.textContent="Cargando claves...";
  try{const result=await callKeyManagement({action:"keys.list"});renderApiKeys(result.keys||[])}catch(error){host.textContent=error.message}
}
$("createApiKeyForm").addEventListener("submit",async event=>{
  event.preventDefault();const button=$("createApiKeyBtn");button.disabled=true;button.textContent="Creando...";
  try{const result=await callKeyManagement({action:"keys.create",name:$("apiKeyName").value.trim()});$("newApiKeyValue").textContent=result.api_key;$("newApiKeyBox").classList.remove("hidden");await loadApiKeys()}
  catch(error){toast(error.message)}finally{button.disabled=false;button.innerHTML='Create API Key <span>↗</span>'}
});
$("copyNewApiKey").addEventListener("click",async()=>{const value=$("newApiKeyValue").textContent;try{await navigator.clipboard.writeText(value);$("copyNewApiKey").textContent="Copied"}catch{$("copyNewApiKey").textContent="Copy failed"}});
$("refreshApiKeys").addEventListener("click",loadApiKeys);


async function readAIStream(response,provider,target){
  if(!response.body)throw new Error("El servidor no devolvió un flujo de datos.");
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",fullText="";
  const append=text=>{if(text){fullText+=text;target.textContent=fullText;$("chatMessages").scrollTop=$("chatMessages").scrollHeight}};
  try{
    while(true){
      const{value,done}=await reader.read();if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      const events=buffer.split(/\r?\n/);buffer=events.pop()||"";
      for(const line of events){
        if(!line.startsWith("data:"))continue;
        const raw=line.slice(5).trim();if(!raw||raw==="[DONE]")continue;
        let data;try{data=JSON.parse(raw)}catch{continue}
        if(data?.type==="delta")append(data.text||"");
        else if(data?.type==="error")throw new Error(data.error||"El flujo de respuesta falló.");
      }
    }
    if(buffer.startsWith("data:")){const raw=buffer.slice(5).trim();if(raw&&raw!=="[DONE]"){try{const data=JSON.parse(raw);if(data?.type==="delta")append(data.text||"");else if(data?.type==="error")throw new Error(data.error||"El flujo de respuesta falló.")}catch(error){if(error instanceof Error&&error.message!=="Unexpected end of JSON input")throw error}}}
  }finally{reader.releaseLock()}
  if(!fullText.trim())throw new Error("El proveedor devolvió una respuesta vacía.");
  return fullText;
}

function addChatMessage(role,content,provider){const welcome=$("chatMessages").querySelector(".chat-empty");if(welcome)welcome.remove();const element=document.createElement("div");element.className="chat-message "+role;const label=document.createElement("span");label.className="message-label";label.textContent=role==="user"?"YOU":({groq:"GROQ",openrouter:"OPENROUTER",google:"GOOGLE GEMINI"}[provider||$("providerSelect").value]||"AI HUB");const body=document.createElement("div");body.textContent=content;element.append(label,body);$("chatMessages").append(element);$("chatMessages").scrollTop=$("chatMessages").scrollHeight;return body}
function syncProviderSelection(){const provider=$("providerSelect").value,model=$("modelSelect");model.innerHTML=provider==="groq"?'<option value="openai/gpt-oss-120b">OpenAI GPT-OSS 120B</option>':provider==="openrouter"?'<option value="nvidia/nemotron-3.5-super-vl:free">Nemotron 3.5 Super VL · Free</option>':'<option value="auto">Gemini Flash Lite · automático</option>';$("requestProvider").textContent=provider==="groq"?"Groq":provider==="openrouter"?"OpenRouter":"Google Gemini";$("requestModel").textContent=model.options[0].text;}
$("providerSelect").addEventListener("change",syncProviderSelection);
$("modelSelect").addEventListener("change",()=>{$("requestModel").textContent=$("modelSelect").selectedOptions[0].text});
syncProviderSelection();
function addLog(entry){requestHistory.unshift(entry);renderLogs();updateMetrics();drawChart()}
function renderLogs(){const body=$("logsBody"),recent=$("recentBody");const query=($("logSearch")?.value||"").trim().toLowerCase(),filter=$("logFilter")?.value||"all";const filtered=requestHistory.filter(item=>(filter==="all"||item.status===filter)&&[item.model,item.status,item.provider].join(" ").toLowerCase().includes(query));body.innerHTML="";if(!filtered.length){const row=document.createElement("tr"),cell=document.createElement("td");cell.colSpan=5;cell.className="empty-table";cell.textContent=requestHistory.length?"No hay resultados para este filtro.":"Todavía no hay solicitudes registradas.";row.append(cell);body.append(row)}else filtered.forEach(item=>body.append(makeLogRow(item,true)));$("logCount").textContent=filtered.length+" solicitudes";recent.innerHTML="";if(!requestHistory.length){const row=document.createElement("tr"),cell=document.createElement("td");cell.colSpan=4;cell.className="empty-table";cell.textContent="Aún no hay actividad. Envía una solicitud desde Playground.";row.append(cell);recent.append(row)}else requestHistory.slice(0,5).forEach(item=>recent.append(makeLogRow(item,false)))}
function makeLogRow(item,full){const row=document.createElement("tr");const values=full?[item.time,item.provider||"Google",item.model,item.duration===null?"—":item.duration+" ms",item.status]:[item.time,item.model,item.duration===null?"—":item.duration+" ms",item.status];values.forEach((value,index)=>{const cell=document.createElement("td");cell.textContent=value;if((full&&index===4)||(!full&&index===3)){cell.className="table-status "+(item.status==="SUCCESS"?"success":"error")}row.append(cell)});return row}
function updateMetrics(){const total=requestHistory.length,success=requestHistory.filter(x=>x.status==="SUCCESS").length,measured=requestHistory.filter(x=>Number.isFinite(x.duration));$("requestCount").textContent=total;$("successRate").textContent=total?Math.round(success/total*100)+"%":"—";$("successCaption").textContent=total?success+" de "+total+" solicitudes exitosas":"Sin solicitudes todavía";$("averageLatency").textContent=measured.length?Math.round(measured.reduce((sum,x)=>sum+x.duration,0)/measured.length)+" ms":"—";$("chartHeadline").textContent=activeChart==="requests"?total:(measured.length?Math.round(measured.reduce((sum,x)=>sum+x.duration,0)/measured.length):0);$("chartDescription").textContent=activeChart==="requests"?"solicitudes registradas":"ms de latencia promedio"}
function drawChart(){const canvas=$("activityChart");if(!canvas)return;const rect=canvas.getBoundingClientRect(),width=Math.max(280,rect.width),height=Math.max(120,rect.height),dpr=window.devicePixelRatio||1;canvas.width=width*dpr;canvas.height=height*dpr;const ctx=canvas.getContext("2d");ctx.scale(dpr,dpr);ctx.clearRect(0,0,width,height);const values=requestHistory.slice(0,12).reverse();const hasData=values.length>0;$("chartEmpty").classList.toggle("hidden",hasData);const isLatency=activeChart==="latency";const series=values.map((item,index)=>isLatency?(item.duration??0):index+1);if(!hasData)return;const left=28,right=width-10,top=12,bottom=height-25,plotH=bottom-top,plotW=right-left;ctx.strokeStyle="#2b302d";ctx.lineWidth=1;ctx.font="9px system-ui";ctx.fillStyle="#929892";for(let i=0;i<4;i++){const y=top+(plotH/3)*i;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillText(isLatency?String(Math.round(Math.max(...series,1)*(1-i/3))):String(Math.round(Math.max(...series,1)*(1-i/3))),2,y+3)}const max=Math.max(...series,1)*1.15;const points=series.map((v,i)=>({x:left+(series.length===1?plotW/2:(plotW/(series.length-1))*i),y:bottom-(v/max)*plotH}));ctx.strokeStyle=isLatency?"#f5a623":"#3ecf8e";ctx.lineWidth=2;ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();points.forEach(p=>{ctx.beginPath();ctx.arc(p.x,p.y,3,0,Math.PI*2);ctx.fillStyle=isLatency?"#f5a623":"#3ecf8e";ctx.fill()});ctx.fillStyle="#929892";ctx.font="9px system-ui";ctx.fillText("OLD",left,bottom+17);ctx.textAlign="right";ctx.fillText("LATEST",right,bottom+17);ctx.textAlign="left"}
document.querySelectorAll("[data-chart]").forEach(button=>button.addEventListener("click",()=>{activeChart=button.dataset.chart;document.querySelectorAll("[data-chart]").forEach(el=>el.classList.toggle("active",el===button));updateMetrics();drawChart()}));
window.addEventListener("resize",()=>{if(!$("dashboard").classList.contains("hidden"))drawChart()});
$("logSearch").addEventListener("input",renderLogs);$("logFilter").addEventListener("change",renderLogs);
$("exportLogs").addEventListener("click",()=>{if(!requestHistory.length){$("logCount").textContent="No hay datos para exportar";return}const rows=[["time","provider","model","duration_ms","status"],...requestHistory.map(x=>[x.time,x.provider||"Google",x.model,x.duration??"",x.status])];const csv=rows.map(row=>row.map(value=>'"'+String(value).replace(/"/g,'""')+'"').join(",")).join("\n");const blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="ai-hub-session-logs.csv";link.click();URL.revokeObjectURL(url)});
$("chatForm").addEventListener("submit",async event=>{event.preventDefault();const message=$("prompt").value.trim();if(!message)return;if(!supabase||!currentSession){showAuth("Inicia sesión para utilizar Playground.","login");return}const provider=$("providerSelect").value,requestedModel=$("modelSelect").value;addChatMessage("user",message,provider);$("prompt").value="";$("sendBtn").disabled=true;$("sendBtn").textContent="Procesando...";const responseElement=addChatMessage("ai","Conectando con "+({groq:"Groq",openrouter:"OpenRouter",google:"Google Gemini"}[provider]||"AI HUB")+"...",provider);const started=performance.now();let status="ERROR",model=requestedModel==="auto"?"Gemini automatic":requestedModel,duration=null;try{const{data:{session},error:sessionError}=await supabase.auth.getSession();if(sessionError||!session)throw new Error("Tu sesión ha expirado. Inicia sesión nuevamente.");const useStreaming=$("streamToggle").checked;const response=await fetch(getEdgeFunctionUrl(),{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token,"apikey":getConfig().key},body:JSON.stringify({message,provider,model:requestedModel,stream:useStreaming,...(activeConversationId?{conversation_id:activeConversationId}:{})})});if(!response.ok){let errorData={};try{errorData=await response.json()}catch{}throw new Error(errorData.error||"Error del servidor: "+response.status)}if(useStreaming){const cid=response.headers.get("X-AI-Hub-Conversation-Id");if(cid){activeConversationId=cid;localStorage.setItem(CONVERSATION_KEY+":"+currentSession.user.id,cid)}model=requestedModel==="auto"?"Gemini automático":requestedModel;await readAIStream(response,provider,responseElement)}else{const result=await response.json();if(!result.success)throw new Error(result.error||"La solicitud falló.");model=result.model||model;if(result.conversation_id){activeConversationId=result.conversation_id;localStorage.setItem(CONVERSATION_KEY+":"+currentSession.user.id,result.conversation_id)}responseElement.textContent=result.response||"Respuesta vacía."}duration=Math.round(performance.now()-started);status="SUCCESS"}catch(error){duration=Math.round(performance.now()-started);responseElement.textContent="Error: "+error.message}finally{addLog({time:new Date().toLocaleTimeString(),provider:({groq:"Groq",openrouter:"OpenRouter",google:"Google"}[provider]||provider),model,status,duration});$("sendBtn").disabled=false;$("sendBtn").textContent="Ejecutar instrucción ↗"}});
$("clearChat").addEventListener("click",()=>{activeConversationId=null;if(currentSession)localStorage.removeItem(CONVERSATION_KEY+":"+currentSession.user.id);$("chatMessages").innerHTML='<div class="chat-empty"><div class="chat-empty-mark">AI</div><h2>Start a conversation</h2><p>Elige un proveedor y envía tu primer prompt.</p><div class="prompt-suggestions"><button class="suggestion" data-prompt="Resume en tres puntos qué puede hacer AI HUB.">Resume AI HUB</button><button class="suggestion" data-prompt="Escribe una función JavaScript para validar un correo electrónico.">Código JavaScript</button><button class="suggestion" data-prompt="Explícame brevemente qué es una API gateway.">Explain API gateway</button></div></div>';bindSuggestions()});
function bindSuggestions(){document.querySelectorAll("[data-prompt]").forEach(button=>button.addEventListener("click",()=>{$("prompt").value=button.dataset.prompt;$("prompt").focus()}))}
bindSuggestions();$("prompt").addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.shiftKey){event.preventDefault();$("chatForm").requestSubmit()}});


const LANGUAGE_KEY="ai_hub_language";
const translations={
 "Resumen":"Overview","Proveedores de IA":"AI Providers","Claves API":"API Keys","Registro de solicitudes":"Request logs","Ajustes":"Settings",
 "ESPACIO DE TRABAJO":"WORKSPACE","Estado del gateway":"Gateway status","Espacio listo":"Workspace ready","Cerrar sesión":"Sign out","Gateway activo":"Gateway online","Documentación ↗":"Docs ↗",
 "RESUMEN DEL ESPACIO":"WORKSPACE OVERVIEW","Actividad de tu gateway en esta sesión.":"Gateway activity in this session.","＋ Nueva solicitud":"+ New request","Ver proveedores ↗":"View providers ↗",
 "Solicitudes totales":"Total requests","Tasa de éxito":"Success rate","Latencia media":"Avg. latency","Proveedores activos":"Active providers","Solicitudes en esta sesión":"Requests in this session","Tiempo medio de respuesta":"Average response time","Sin solicitudes todavía":"No requests yet",
 "RENDIMIENTO":"PERFORMANCE","Actividad de solicitudes":"Request activity","Solicitudes":"Requests","Latencia":"Latency","ACTIVIDAD RECIENTE":"LATEST ACTIVITY","Solicitudes recientes":"Recent requests","Hora":"Time","Duración":"Duration","Estado":"Status","Ver registros ↗":"View logs ↗",
 "PRUEBAS Y EXPERIMENTACIÓN":"TEST & EXPERIMENT","Prueba instrucciones con los proveedores configurados.":"Test prompts with configured providers.","TRANSMISIÓN":"STREAMING","Activado":"Enabled","PROVEEDOR":"PROVIDER","MODELO":"MODEL","Limpiar conversación":"Clear conversation","NUEVA CONVERSACIÓN":"NEW CONVERSATION","¿Qué tienes en mente?":"What do you have in mind?","Elige un proveedor y envía tu primer prompt.":"Choose a provider and send your first prompt.","Ejecutar instrucción ↗":"Run prompt ↗",
 "CONEXIONES DE MODELOS":"MODEL CONNECTIONS","Proveedores disponibles a través de tu gateway.":"Providers available through your gateway.","Configurado":"Configured","Probar ↗":"Try ↗",
 "GESTIÓN DE CREDENCIALES":"CREDENTIAL MANAGEMENT","Administra el acceso de tus aplicaciones al gateway.":"Manage your applications' access to the gateway.","NUEVA CREDENCIAL":"NEW CREDENTIAL","Nueva API Key":"New API Key","La clave completa se muestra una sola vez. AI HUB guarda únicamente su hash.":"The full key is shown only once. AI HUB stores only its hash.","Nombre de la clave":"Key name","Crear API Key ↗":"Create API Key ↗","POLÍTICA DE USO":"USAGE POLICY","Límites de uso":"Usage limits","Claves activas por cuenta":"Active keys per account","Solicitudes por clave al día":"Requests per key per day","TUS CREDENCIALES":"YOUR CREDENTIALS","Tus API Keys":"Your API Keys","↻ Actualizar":"↻ Refresh","INTEGRACIÓN EN EL SERVIDOR":"SERVER-SIDE INTEGRATION","Inicio rápido":"Quick start","Nunca publiques tu clave en código del navegador.":"Never expose your key in browser code.",
 "CONFIGURACIÓN DEL PROYECTO":"PROJECT CONFIGURATION","Ajustes.":"Settings.","Estado de conexión y sesión del workspace.":"Workspace connection and session status.","Idioma de la interfaz":"Interface language","Selecciona el idioma que quieres utilizar en AI HUB.":"Choose the language you want to use in AI HUB.","Idioma":"Language","Conexión protegida":"Protected connection","La configuración de conexión se gestiona internamente. Las credenciales no se muestran ni se editan desde esta pantalla.":"Connection settings are managed internally. Credentials are not shown or editable on this screen.","Verificar sesión":"Check session","Cancelar":"Cancel","Confirmar":"Confirm","¿Continuar?":"Continue?","Copiar clave":"Copy key","Cópiala ahora":"Copy it now"
};
function applyLanguage(language){
 const english=language==="en";document.documentElement.lang=english?"en":"es";
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
 nodes.forEach(node=>{const value=node.nodeValue.trim();if(!value)return;const translated=translations[value];if(english&&translated)node.nodeValue=node.nodeValue.replace(value,translated);else if(!english){const original=Object.keys(translations).find(key=>translations[key]===value);if(original)node.nodeValue=node.nodeValue.replace(value,original)}});
 document.querySelectorAll("[placeholder]").forEach(el=>{const value=el.getAttribute("placeholder");const pairs={"Escribe tu prompt aquí...":"Type your prompt here...","Mi aplicación":"My application","tu@correo.com":"you@email.com","Tu contraseña":"Your password","Mínimo 8 caracteres":"At least 8 characters"};if(english&&pairs[value])el.placeholder=pairs[value];else if(!english)Object.keys(pairs).forEach(k=>{if(pairs[k]===value)el.placeholder=k})});
 const select=$("languageSelect");if(select)select.value=language;
 try{localStorage.setItem(LANGUAGE_KEY,language)}catch{}
}
const savedLanguage=(()=>{try{return localStorage.getItem(LANGUAGE_KEY)==="en"?"en":"es"}catch{return"es"}})();
applyLanguage(savedLanguage);
$("languageSelect").addEventListener("change",event=>applyLanguage(event.target.value));


async function memoryAction(action,id){
 if(!currentSession)throw new Error("Inicia sesión para administrar tu memoria.");
 const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Tu sesión ha expirado.");
 const response=await fetch(getEdgeFunctionUrl(),{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token,"apikey":getConfig().key},body:JSON.stringify({action,...(id?{id}:{})})});
 const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"No se pudo completar la acción.");return result;
}
async function refreshMemory(){
 const box=$("memoryManager");if(!box)return;box.textContent="Cargando memoria...";
 try{const result=await memoryAction("memory.list");box.innerHTML="";if(!result.memories.length){box.textContent="Todavía no hay recuerdos guardados. AI HUB guardará algunos datos cuando indiques claramente que los recuerde.";return;}
 result.memories.forEach(item=>{const row=document.createElement("div");row.className="memory-row";const content=document.createElement("span");content.textContent=item.content;const remove=document.createElement("button");remove.type="button";remove.className="secondary-btn";remove.textContent="Eliminar";remove.addEventListener("click",async()=>{try{await memoryAction("memory.delete",item.id);await refreshMemory()}catch(error){toast(error.message)}});row.append(content,remove);box.append(row)});
 }catch(error){box.textContent=error.message}
}
$("refreshMemory")?.addEventListener("click",refreshMemory);
$("clearMemory")?.addEventListener("click",async()=>{const confirmed=await askConfirm("Borrar memoria","Se eliminarán los recuerdos guardados de tu cuenta. Las conversaciones permanecerán guardadas.");if(!confirmed)return;try{await memoryAction("memory.clear");await refreshMemory();toast("Memoria borrada.")}catch(error){toast(error.message)}});

$("settingsMessage").textContent="La conexión se configura de forma segura fuera de esta pantalla.";
$("recheckConnection").addEventListener("click",checkSession);
$("userAvatar").addEventListener("click",()=>{const menu=$("profileMenu"),open=menu.classList.contains("hidden");menu.classList.toggle("hidden",!open);$("userAvatar").setAttribute("aria-expanded",String(open))});
$("closeProfileMenu").addEventListener("click",()=>{$("profileMenu").classList.add("hidden");$("userAvatar").setAttribute("aria-expanded","false")});
$("openPlans").addEventListener("click",()=>{$("profileMenu").classList.add("hidden");$("userAvatar").setAttribute("aria-expanded","false");navigate("plans")});
$("profileLogout").addEventListener("click",()=>$("logoutBtn").click());
document.addEventListener("click",event=>{if(!event.target.closest(".profile-wrap")){$("profileMenu").classList.add("hidden");$("userAvatar").setAttribute("aria-expanded","false")}});
$("plusPlanButton").addEventListener("click",()=>toast("La contratación de Plus todavía no está disponible."));
navigate("dashboard");renderLogs();updateMetrics();checkSession();
function toast(message){const region=$("toastRegion");if(!region)return;const item=document.createElement("div");item.className="toast";item.textContent=message;region.append(item);setTimeout(()=>item.remove(),3500)}
function askConfirm(title,message){return new Promise(resolve=>{const modal=$("confirmModal");$("confirmTitle").textContent=title;$("confirmMessage").textContent=message;modal.classList.remove("hidden");const finish=value=>{modal.classList.add("hidden");$("confirmAccept").removeEventListener("click",yes);$("confirmCancel").removeEventListener("click",no);resolve(value)};const yes=()=>finish(true),no=()=>finish(false);$("confirmAccept").addEventListener("click",yes);$("confirmCancel").addEventListener("click",no)})}
const landingSnippets={
javascript:'const response = await fetch(AI_HUB_ENDPOINT, {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "x-ai-hub-key": process.env.AI_HUB_API_KEY\n  },\n  body: JSON.stringify({\n    provider: "google",\n    model: "auto",\n    message: "Hola, AI HUB"\n  })\n});',
python:'response = requests.post(\n    AI_HUB_ENDPOINT,\n    headers={"x-ai-hub-key": os.environ["AI_HUB_API_KEY"]},\n    json={"provider": "google", "model": "auto", "message": "Hola, AI HUB"}\n)',
curl:'curl -X POST "$AI_HUB_ENDPOINT" \\\n  -H "Content-Type: application/json" \\\n  -H "x-ai-hub-key: $AI_HUB_API_KEY" \\\n  -d \'{"provider":"google","model":"auto","message":"Hola, AI HUB"}\''
};
document.querySelectorAll("[data-code-tab]").forEach(tab=>tab.addEventListener("click",()=>{const key=tab.dataset.codeTab;document.querySelectorAll("[data-code-tab]").forEach(el=>{el.classList.toggle("active",el===tab);el.setAttribute("aria-selected",String(el===tab))});$("landingCode").textContent=landingSnippets[key]}));
document.querySelectorAll("[data-copy-target]").forEach(button=>button.addEventListener("click",async()=>{const target=$(button.dataset.copyTarget);try{await navigator.clipboard.writeText(target.textContent);button.textContent="Copiado ✓";setTimeout(()=>button.textContent="Copiar código",1800)}catch{toast("No se pudo copiar el código.")}}));
if(supabase&&!recoveryListenerRegistered){recoveryListenerRegistered=true;supabase.auth.onAuthStateChange((event)=>{if(event==="PASSWORD_RECOVERY"){recoveryMode=true;showAuth("Define una nueva contraseña para tu cuenta.","signup");$("authPanel").classList.add("auth-mode");$("authHeading").textContent="Restablecer contraseña";$("authSubtitle").textContent="Elige una contraseña nueva y segura.";$("loginForm").classList.add("hidden");$("signupForm").classList.remove("hidden");$("authTabs").classList.add("hidden");$("signupEmail").classList.add("hidden");$("signupPassword").setAttribute("autocomplete","new-password");$("signupForm").querySelector("button[type=submit] span").textContent="Guardar nueva contraseña"}})}
$("signupForm").addEventListener("submit",async event=>{if(!recoveryMode)return;event.preventDefault();event.stopImmediatePropagation();const password=$("signupPassword").value,button=$("signupForm").querySelector("button[type=submit]");button.disabled=true;try{const{error}=await supabase.auth.updateUser({password});if(error)throw error;recoveryMode=false;toast("Contraseña actualizada correctamente.");$("signupPassword").value="";hideAuth()}catch(error){$("authMessage").textContent=error.message}finally{button.disabled=false}},true);
