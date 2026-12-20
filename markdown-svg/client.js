window.__ModuleLoader__.load({id:"@local/markdown-svg",factory(require){const module={exports:{}};const exports=module.exports;
var ao=Object.create;var I=Object.defineProperty;var ro=Object.getOwnPropertyDescriptor;var no=Object.getOwnPropertyNames;var io=Object.getPrototypeOf,so=Object.prototype.hasOwnProperty;var lo=(e,o)=>{for(var a in o)I(e,a,{get:o[a],enumerable:!0})},B=(e,o,a,n)=>{if(o&&typeof o=="object"||typeof o=="function")for(let i of no(o))!so.call(e,i)&&i!==a&&I(e,i,{get:()=>o[i],enumerable:!(n=ro(o,i))||n.enumerable});return e};var U=(e,o,a)=>(a=e!=null?ao(io(e)):{},B(o||!e||!e.__esModule?I(a,"default",{value:e,enumerable:!0}):a,e)),co=e=>B(I({},"__esModule",{value:!0}),e);var zo={};lo(zo,{apply:()=>yo,inject:()=>xo});module.exports=co(zo);var t=U(require("react"),1);var H="http://www.w3.org/2000/svg";function uo(e){let o=/^(?:<\?xml\s[^?]*\?>\s*)?<svg(?=[\s/>])/.exec(e);if(!o)return e;let a=/^(?:[^<>"']|"[^"]*"|'[^']*')*>/.exec(e.slice(o[0].length));return!a||/\sxmlns\s*=/.test(a[0])?e:`${o[0]} xmlns="${H}"${e.slice(o[0].length)}`}function F(e,o){return new Promise((a,n)=>{let i=new Image;function s(d){o.removeEventListener("abort",l),i.onload=i.onerror=null;let{naturalWidth:u,naturalHeight:c}=i;i.removeAttribute("src"),d?n(d):u>0&&c>0?u>16384||c>16384||u*c>32e6?n(new RangeError("limit")):a({width:u,height:c}):n(new Error("image"))}let l=()=>s(o.reason);o.addEventListener("abort",l,{once:!0}),i.onload=()=>s(),i.onerror=()=>s(new Error("image"));try{i.src=e}catch(d){s(d)}})}async function D(e,o){if(o.throwIfAborted(),e.length>1e5)throw new RangeError("limit");let a=`data:image/svg+xml;charset=utf-8,${encodeURIComponent(uo(e.trim()))}`,{width:n,height:i}=await F(a,o);o.throwIfAborted();let s=`<svg xmlns="${H}" width="${n}" height="${i}"><image width="100%" height="100%" href="${a}"/></svg>`,l=URL.createObjectURL(new Blob([s],{type:"image/svg+xml;charset=utf-8"})),d=!1;function u(){d||URL.revokeObjectURL(l),d=!0}try{return await F(l,o),o.throwIfAborted(),{url:l,width:n,height:i,dispose:u}}catch(c){throw u(),c}}function T(e,o){if(e.length>1e5)return o||!e.trim()?"":e;let a=e.trim();if(!o||a.endsWith("-->"))return a;if(!a.endsWith(">"))return"";let n=a.lastIndexOf("<");return a.startsWith("</svg",n)||a.endsWith("/>")&&a.startsWith("<svg",n)?a:""}function X(e,o,a){if(!o)return"source";let n=e?.code===o?e.status:"loading";return a&&n!=="ready"?"source":n}function q(e=D){let o={status:"source",code:""},a,n=new Set;function i(s){let l=o;o=s,l.image?.dispose();for(let d of n)d()}return{getSnapshot:()=>o,subscribe(s){return o.status!=="disposed"&&n.add(s),()=>n.delete(s)},async update(s){if(o.status==="disposed"||o.code===s)return;if(a?.abort(),a=void 0,!s)return i({status:"source",code:s});let l={status:"loading",code:s};if(i(l),await Promise.resolve(),o!==l)return;a=new AbortController;let d;try{d=await e(s,a.signal)}catch(u){if(o!==l)return;a=void 0;let c=u instanceof RangeError?"limit":"image";return i({status:"error",code:s,reason:c})}if(o!==l)return d.dispose();a=void 0,i({status:"ready",code:s,image:d})},failImage(s){o.status==="ready"&&o.image===s&&i({status:"error",code:o.code,reason:"image"})},dispose(){o.status!=="disposed"&&(n.clear(),a?.abort(),a=void 0,i({status:"disposed",code:""}))}}}function P(e){return Number.isNaN(e)?1:Math.max(.1,Math.min(8,e))}function K(e,o){return!o||e<=.1&&o>0?e:P(e*Math.exp(-Math.max(-80,Math.min(80,o))*.01))}function Y(e){return e<.01?"<1%":`${Math.round(e*100)}%`}function J(e,o){if(!e||!Number.isFinite(e.width)||!Number.isFinite(e.height)||e.width<=0||e.height<=0)return 1;let a=Number.isFinite(o.width)?Math.max(1,o.width-32):1,n=Number.isFinite(o.height)?Math.max(1,o.height-32):1;return Math.min(8,a/e.width,n/e.height)}var L=U(require("react"),1),po={source:"M7 6 1.5 12 7 18 M17 6l5.5 6-5.5 6 M14 3l-4 18",expand:"M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6",back:"M9 5 2 12l7 7M3 12h18",close:"M5 5l14 14M19 5 5 19",minus:"M4 12h16",plus:"M4 12h16M12 4v16",chevron:"M5 9l7 7 7-7",check:"m4 12 5 5L20 6"};function x({name:e,size:o=14}){return L.default.createElement("svg",{"aria-hidden":"true",focusable:"false",width:o,height:o,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round"},L.default.createElement("path",{d:po[e]}))}var Q=`
.local-svg-diagram {
  position: relative;
  min-width: 0;
  margin: 16px 0;
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.local-svg-diagram:not(:last-child) { margin-bottom: 11px; }
.local-svg-diagram[data-view="preview"] {
  background: var(--dsw-alias-bg-layer-1);
  border-radius: 14px;
}
.local-svg-header, .local-svg-actions, .local-svg-zoom-tools {
  display: flex;
  align-items: center;
}
.local-svg-header {
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px 8px 22px;
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.local-svg-language { font-family: ui-monospace, monospace; }
.local-svg-actions { gap: 4px; }
.local-svg-diagram[data-view="source"] .local-svg-header { padding: 0; }
.local-svg-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  gap: 4px;
  width: 24px;
  height: 24px;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.local-svg-button > svg { display: block; flex: none; }
.local-svg-button:disabled { opacity: .4; cursor: default; }
.local-svg-button[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); }
.local-svg-back { width: auto; height: auto; min-height: 28px; padding: 0 8px; }
.local-svg-image-button {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 6px 22px 20px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: zoom-in;
}
.local-svg-diagram .local-svg-image-button img {
  display: block;
  width: auto;
  max-width: 100%;
  height: auto;
  max-height: 65dvh;
  object-fit: contain;
  margin: auto;
}
.local-svg-note { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.local-svg-note[role="alert"] { color: var(--dsw-alias-state-error-primary); }

/* The native dialog is in the top layer, but owned by the fence. Its clear
   stage keeps the window caption and the floating controls out of the image. */
.local-svg-zoom-dialog {
  position: fixed;
  inset: var(--dsh-frame-overlay-top, 20px) 0 0;
  width: 100%;
  height: calc(100dvh - var(--dsh-frame-overlay-top, 20px));
  max-width: none;
  max-height: none;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  overflow: hidden;
}
.local-svg-zoom-dialog, .local-svg-zoom-dialog * { -webkit-app-region: no-drag; }
.local-svg-zoom-dialog::backdrop {
  background: color-mix(in srgb, var(--dsw-alias-bg-overlay) 78%, transparent);
  backdrop-filter: blur(8px);
}
.local-svg-zoom-viewport {
  position: absolute;
  inset: 40px 24px 54px;
  overflow: auto;
  overscroll-behavior: contain;
}
.local-svg-zoom-surface { min-width: 100%; min-height: 100%; display: flex; }
.local-svg-diagram .local-svg-zoom-image {
  display: block;
  flex: none;
  max-width: none;
  max-height: none;
  object-fit: contain;
  margin: auto;
  user-select: none;
}
.local-svg-diagram .local-svg-image-button img, .local-svg-diagram .local-svg-zoom-image {
  --local-svg-paper: color-mix(in srgb, var(--dsw-alias-bg-base) 62%, var(--dsw-alias-label-primary));
  --local-svg-square: color-mix(in srgb, var(--dsw-alias-bg-base) 56%, var(--dsw-alias-label-primary));
  background: repeating-conic-gradient(var(--local-svg-paper) 0 25%, var(--local-svg-square) 25% 50%) 0 0 / 16px 16px;
}
.local-svg-zoom-close, .local-svg-zoom-tools, .local-svg-zoom-options {
  position: absolute;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l1), 0 4px 18px color-mix(in srgb, currentColor 9%, transparent);
}
.local-svg-zoom-close { top: 0; right: 20px; width: 36px; height: 36px; border-radius: 50%; }
.local-svg-zoom-tools {
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  gap: 2px;
  padding: 4px 6px;
  border-radius: 12px;
}
.local-svg-zoom-tools .local-svg-button { width: 28px; height: 28px; }
.local-svg-zoom-tools .local-svg-zoom-percent {
  width: auto;
  min-width: 62px;
  padding: 0 6px;
  font-variant-numeric: tabular-nums;
}
.local-svg-zoom-options {
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100vw - 24px);
  max-height: calc(100dvh - 110px);
  overflow: auto;
  border-radius: 10px;
  padding: 4px;
}
.local-svg-zoom-options .local-svg-button {
  width: 100%;
  height: auto;
  min-height: 30px;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 10px;
}
.local-svg-button:focus-visible, .local-svg-image-button:focus-visible, .local-svg-zoom-viewport:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: 2px;
}
.local-svg-zoom-close:focus-visible, .local-svg-zoom-options .local-svg-button:focus-visible { outline-offset: -2px; }
@media (hover: hover) {
  .local-svg-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
  .local-svg-button[data-tip]:hover:not(:disabled)::after { display: block; }
}
.local-svg-button[data-tip]::after {
  display: none;
  position: absolute;
  z-index: 1;
  bottom: calc(100% + 6px);
  right: 0;
  width: max-content;
  max-width: min(180px, 50vw);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l1);
  content: attr(data-tip);
  pointer-events: none;
}
.local-svg-button[data-tip]:focus-visible::after { display: block; }
.local-svg-header .local-svg-button::after, .local-svg-zoom-close::after { bottom: auto; top: calc(100% + 6px); }
.local-svg-zoom-tools .local-svg-button::after { right: 50%; transform: translateX(50%); }
@media (max-width: 520px) {
  .local-svg-header { padding-inline: 14px 10px; }
  .local-svg-image-button { padding-inline: 14px; }
  .local-svg-zoom-viewport { inset-inline: 4px; }
  .local-svg-zoom-close { right: 12px; }
}
@media (pointer: coarse) {
  .local-svg-actions .local-svg-button, .local-svg-zoom-tools .local-svg-button { min-width: 36px; min-height: 36px; }
  .local-svg-zoom-viewport { bottom: 64px; }
}
`;var R="localMarkdownSvg",mo="1.1.0",oo="conversation.chat.markdown.fence",vo={en:{loading:"Preparing SVG preview\u2026",limit:"SVG exceeds the preview limits. Shorten the source or reduce the dimensions.",image:"Could not load the SVG image. Check the markup and dimensions below.",source:"View source",back:"Back to preview",diagram:"SVG image",enlarge:"Enlarge preview",close:"Close",zoomIn:"Zoom in",zoomOut:"Zoom out",zoom:"Zoom",fit:"Fit to window",actual:"Actual size"},zh:{loading:"\u6B63\u5728\u51C6\u5907 SVG \u9884\u89C8\u2026",limit:"SVG \u8D85\u51FA\u9884\u89C8\u9650\u5236\uFF0C\u8BF7\u7F29\u77ED\u6E90\u7801\u6216\u7F29\u5C0F\u56FE\u7247\u5C3A\u5BF8\u3002",image:"SVG \u56FE\u7247\u52A0\u8F7D\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u4E0B\u65B9\u6E90\u7801\u7684\u683C\u5F0F\u548C\u5C3A\u5BF8\u3002",source:"\u67E5\u770B\u6E90\u7801",back:"\u8FD4\u56DE\u9884\u89C8",diagram:"SVG \u56FE\u7247",enlarge:"\u653E\u5927\u9884\u89C8",close:"\u5173\u95ED",zoomIn:"\u653E\u5927",zoomOut:"\u7F29\u5C0F",zoom:"\u7F29\u653E",fit:"\u9002\u5E94\u7A97\u53E3",actual:"\u539F\u59CB\u5927\u5C0F"}},$=new Map,O=new Map,ho=()=>null,bo=()=>()=>{};function fo({resource:e,t:o,id:a,onClose:n,onImageError:i,description:s}){let l=(0,t.useRef)(null),d=(0,t.useRef)(null),u=(0,t.useRef)(null),c=(0,t.useRef)(null),z=(0,t.useRef)(null),[w,v]=(0,t.useState)(!1),{width:h,height:p}=e,[g,k]=(0,t.useState)({width:1,height:1}),[S,N]=(0,t.useState)(0),[b,V]=(0,t.useState)(null),eo=J(e,g),m=b??eo,_=Y(m),C=r=>{v(!1),V(P(r))};function A(r){V(r),r===null&&N(f=>f+1),v(!1),z.current?.focus({preventScroll:!0})}let M=(0,t.useRef)(null);M.current={scale:m,zoom:C},(0,t.useEffect)(()=>{let r=l.current,f=r.ownerDocument.activeElement;return r.showModal(),d.current?.focus(),()=>{r.close(),f?.isConnected&&f.focus({preventScroll:!0})}},[]),(0,t.useEffect)(()=>{let r=u.current,f=()=>k({width:r.clientWidth,height:r.clientHeight});f();let W=new ResizeObserver(f);W.observe(r);let Z=y=>{if(!y.ctrlKey&&!y.metaKey)return;y.preventDefault(),y.stopPropagation();let to=y.deltaMode===1?16:y.deltaMode===2?r.clientHeight:1,j=K(M.current.scale,y.deltaY*to);j!==M.current.scale&&M.current.zoom(j)};return r.addEventListener("wheel",Z,{passive:!1}),()=>{W.disconnect(),r.removeEventListener("wheel",Z)}},[]),(0,t.useEffect)(()=>(O.set(a,()=>{let r=c.current?.getBoundingClientRect(),f=u.current;return{open:!0,scale:m*100,mode:b===null?"fit":"fixed",imageLoaded:!!c.current?.naturalWidth,intrinsicSize:{width:h,height:p},viewport:{width:f?.clientWidth,height:f?.clientHeight},renderedSize:{width:r?.width,height:r?.height},expectedSize:{width:h*m,height:p*m}}}),()=>O.delete(a)),[a,m,b,h,p,g]),(0,t.useEffect)(()=>{let r=c.current;r&&(r.style.setProperty("width",`${h*m}px`,"important"),r.style.setProperty("height",`${p*m}px`,"important"),r.style.setProperty("max-width","none","important"),r.style.setProperty("max-height","none","important"),b===null&&(u.current.scrollLeft=0,u.current.scrollTop=0))},[h,p,m,b,S]);let E=(0,t.useRef)(!1);function G(r){return r===l.current||r===u.current||r===c.current?.parentElement}return t.default.createElement("dialog",{ref:l,className:"local-svg-zoom-dialog","data-window-drag-exclude":"","aria-label":o("enlarge"),onCancel:r=>{r.preventDefault(),n()},onKeyDown:r=>{r.key!=="Escape"||!w||(r.preventDefault(),r.stopPropagation(),v(!1),z.current?.focus({preventScroll:!0}))},onPointerDown:r=>{E.current=G(r.target)},onClick:r=>{r.stopPropagation(),E.current&&G(r.target)&&n(),E.current=!1}},t.default.createElement("div",{ref:u,className:"local-svg-zoom-viewport",role:"region",tabIndex:0,"aria-label":o("diagram")},t.default.createElement("div",{className:"local-svg-zoom-surface"},t.default.createElement("img",{ref:c,src:e.url,className:"local-svg-zoom-image",alt:s,draggable:!1,onError:i}))),t.default.createElement("button",{ref:d,type:"button",className:"local-svg-button local-svg-zoom-close",onClick:n,"aria-label":o("close"),"data-tip":o("close")},t.default.createElement(x,{name:"close",size:16})),t.default.createElement("div",{className:"local-svg-zoom-tools",role:"group","aria-label":o("zoom")},t.default.createElement("button",{type:"button",className:"local-svg-button",onClick:()=>C(m/1.25),disabled:m<=.1,"aria-label":o("zoomOut"),"data-tip":o("zoomOut")},t.default.createElement(x,{name:"minus"})),t.default.createElement("div",{onBlur:r=>{r.currentTarget.contains(r.relatedTarget)||v(!1)}},t.default.createElement("button",{ref:z,type:"button",className:"local-svg-button local-svg-zoom-percent","aria-expanded":w,"aria-label":`${o("zoom")} ${_}${b===null?` \xB7 ${o("fit")}`:""}`,onClick:()=>v(r=>!r)},t.default.createElement("span",{"aria-live":"polite"},_),t.default.createElement(x,{name:"chevron",size:12})),w&&t.default.createElement("div",{className:"local-svg-zoom-options",role:"group","aria-label":o("zoom")},t.default.createElement("button",{type:"button",className:"local-svg-button",onClick:()=>A(null),"aria-pressed":b===null},o("fit"),b===null&&t.default.createElement(x,{name:"check"})),t.default.createElement("button",{type:"button",className:"local-svg-button",onClick:()=>A(1),"aria-pressed":b===1},o("actual"),b===1&&t.default.createElement(x,{name:"check"})))),t.default.createElement("button",{type:"button",className:"local-svg-button",onClick:()=>C(m*1.25),disabled:m>=8,"aria-label":o("zoomIn"),"data-tip":o("zoomIn")},t.default.createElement(x,{name:"plus"}))))}function wo({code:e,streaming:o,children:a,t:n}){let i=T(e,o),[s]=(0,t.useState)(()=>Symbol()),[l,d]=(0,t.useState)(null),[u,c]=(0,t.useState)("preview");(0,t.useEffect)(()=>{let N=q();return d(N),()=>N.dispose()},[]),(0,t.useEffect)(()=>{c("preview"),l?.update(i)},[l,i]);let z=(0,t.useSyncExternalStore)(l?.subscribe??bo,l?.getSnapshot??ho),w=X(z,i,o),v=w==="ready",h=w==="error",p=v||h?z:null,g=v&&u!=="source",k=n("diagram"),S=()=>l.failImage(p.image);return(0,t.useEffect)(()=>($.set(s,{state:w,streaming:o,characters:e.length,reason:p?.reason,view:g?"preview":"source",imageLoaded:v}),()=>$.delete(s)),[s,p,e.length,g,v,w,o]),w==="source"?a:t.default.createElement(t.default.Fragment,null,t.default.createElement("style",null,Q),t.default.createElement("figure",{className:"local-svg-diagram","data-svg-state":h?"error":v?"ready":"loading","data-view":g?"preview":"source","aria-label":n("diagram")},v?t.default.createElement("div",{className:"local-svg-header"},g&&t.default.createElement("span",{className:"local-svg-language"},"svg"),t.default.createElement("div",{className:"local-svg-actions"},t.default.createElement("button",{type:"button",className:g?"local-svg-button":"local-svg-button local-svg-back","aria-label":n(g?"source":"back"),"data-tip":g?n("source"):void 0,onClick:()=>c(g?"source":"preview")},t.default.createElement(x,{name:g?"source":"back"}),!g&&n("back")),g&&t.default.createElement("button",{type:"button",className:"local-svg-button","aria-label":n("enlarge"),"data-tip":n("enlarge"),onClick:()=>c("zoom")},t.default.createElement(x,{name:"expand"})))):t.default.createElement("div",{className:"local-svg-note",role:h?"alert":"status"},n(h?p.reason:"loading")),g?t.default.createElement("button",{type:"button",className:"local-svg-image-button",onClick:()=>c("zoom"),"aria-label":`${n("enlarge")} \xB7 ${k}`},t.default.createElement("img",{key:p.image.url,src:p.image.url,alt:k,draggable:!1,onError:S})):a,g&&u==="zoom"&&t.default.createElement(fo,{key:p.image.url,resource:p.image,t:n,id:s,description:k,onImageError:S,onClose:()=>c("preview")})))}var xo=["slots","locale"];function yo(e){e.effect(()=>e.locale.register(R,vo));let o=e.get("cordisInspect");o&&e.effect(()=>o.register({manifest:{id:"MarkdownSvg",description:"Current Chat SVG fence diagnostics.",methods:[{name:"status",description:"Read preview states without source, titles or URLs.",inputSchema:{type:"object",properties:{},additionalProperties:!1},outputSchema:{description:"Plugin version, preview outcomes and zoom geometry."}}]},query:async a=>{if(a!=="status")throw new Error("Unknown diagnostics method");return{version:mo,diagrams:[...$.values()],zoomPreviews:[...O.values()].map(n=>n())}}})),e.slots.inject(oo,()=>e.slots.register({name:oo,key:"svg",id:"@local/markdown-svg/fence/svg",locale:R},wo))}
return module.exports;}});
