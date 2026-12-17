// Scoped styles. Colors come from DSH theme tokens, with fallbacks.

const fg = 'var(--dsw-alias-label-primary, #1d1d1f)'
const fg2 = 'var(--dsw-alias-label-secondary, #5f6368)'
const fg3 = 'var(--dsw-alias-label-tertiary, #8a8f98)'
const line = 'var(--dsw-alias-border-l2, rgba(127,127,127,.22))'
const line1 = 'var(--dsw-alias-border-l1, rgba(127,127,127,.12))'
const bg1 = 'var(--dsw-alias-bg-layer-1, #fff)'
const bg2 = 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.06))'
const hover = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1))'
const accent = 'var(--color-blue-500, #3b82f6)'
const danger = 'var(--dsw-alias-state-error-primary, #d93025)'
const ok = 'var(--dsw-alias-state-success-primary, #188038)'
const warn = 'var(--dsw-alias-state-warn-primary, #b06000)'

export const STYLE = `
.dp-root{height:100%;overflow:auto;color:${fg};font-size:14px;box-sizing:border-box}
.dp-root *{box-sizing:border-box}
.dp-wrap{max-width:1080px;margin:0 auto;padding:28px 32px 64px}
.dp-row{display:flex;align-items:center;gap:8px}
.dp-grow{flex:1;min-width:0}
.dp-h1{font-size:24px;font-weight:600;margin:0}
.dp-h2{font-size:15px;font-weight:600;margin:0}
.dp-muted{color:${fg2}}
.dp-faint{color:${fg3};font-size:12px}
.dp-btn{appearance:none;border:1px solid ${line};background:${bg1};color:${fg};border-radius:8px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.dp-btn:hover{background:${hover}}
.dp-btn:disabled{opacity:.5;cursor:default}
.dp-btn.dp-primary{background:${fg};color:var(--dsw-alias-label-primary-foreground, #fff);border-color:transparent}
.dp-btn.dp-primary:hover{opacity:.88}
.dp-btn.dp-danger{color:${danger}}
.dp-btn.dp-danger.dp-primary{background:${danger};color:#fff}
.dp-btn.dp-ghost{border-color:transparent;background:transparent}
.dp-btn.dp-ghost:hover{background:${hover}}
.dp-btn.dp-small{padding:3px 8px;font-size:12px}
.dp-input,.dp-textarea,.dp-select{width:100%;border:1px solid ${line};border-radius:8px;background:${bg1};color:${fg};font:inherit;font-size:14px;padding:8px 10px;outline:none}
.dp-input:focus,.dp-textarea:focus{border-color:${accent}}
.dp-select{width:auto;padding:6px 8px;font-size:13px}
.dp-textarea{resize:vertical;min-height:80px;line-height:1.5}
.dp-label{display:block;font-size:13px;font-weight:500;margin:14px 0 6px}
.dp-check{display:flex;align-items:center;gap:8px;font-size:13px;color:${fg2};margin-top:10px;cursor:pointer}
.dp-toolbar{display:flex;gap:8px;align-items:center;margin:20px 0 16px;flex-wrap:wrap}
.dp-toolbar .dp-input{max-width:360px}
.dp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
.dp-card{border:1px solid ${line};border-radius:12px;padding:14px 16px;background:${bg1};cursor:pointer;display:flex;flex-direction:column;gap:6px;min-height:118px;text-align:left;font:inherit;color:inherit}
.dp-card:hover{border-color:${fg3}}
.dp-card-title{font-weight:600;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-card-desc{color:${fg2};font-size:13px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;flex:1}
.dp-tag{font-size:11px;padding:1px 6px;border-radius:6px;background:${bg2};color:${fg2}}
.dp-tag.dp-warn{color:${warn}}
.dp-star{color:#f5a623}
.dp-empty{padding:48px 16px;text-align:center;color:${fg2};border:1px dashed ${line};border-radius:12px}
.dp-error{padding:10px 12px;border-radius:8px;background:${bg2};color:${danger};font-size:13px;margin:12px 0}
.dp-notice{padding:10px 12px;border-radius:8px;background:${bg2};color:${fg2};font-size:13px;margin:12px 0;display:flex;gap:8px;align-items:center}
.dp-back{font-size:13px;color:${fg2};cursor:pointer;background:none;border:none;padding:0;font:inherit;margin-bottom:14px;display:inline-flex;gap:4px;align-items:center}
.dp-back:hover{color:${fg}}
.dp-detail{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:28px;margin-top:20px}
@media (max-width:900px){.dp-detail{grid-template-columns:1fr}}
.dp-composer{border:1px solid ${line};border-radius:14px;padding:10px 12px;background:${bg1}}
.dp-composer textarea{border:none;outline:none;width:100%;resize:none;background:transparent;color:${fg};font:inherit;font-size:14px;min-height:56px;line-height:1.5}
.dp-thread{display:flex;align-items:center;gap:10px;padding:10px 8px;border-bottom:1px solid ${line1};cursor:pointer;border-radius:6px}
.dp-thread:hover{background:${hover}}
.dp-thread .dp-actions{visibility:hidden}
.dp-thread:hover .dp-actions{visibility:visible}
.dp-thread-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-dot{width:7px;height:7px;border-radius:50%;background:${ok};flex:none}
.dp-side{display:flex;flex-direction:column;gap:14px}
.dp-panel{border:1px solid ${line};border-radius:12px;padding:14px;background:${bg1}}
.dp-panel.dp-drop{border-color:${accent};border-style:dashed}
.dp-instr{white-space:pre-wrap;color:${fg2};font-size:13px;line-height:1.5;max-height:160px;overflow:hidden;margin-top:8px;cursor:pointer;-webkit-mask-image:linear-gradient(#000 70%,transparent)}
.dp-bar{height:6px;border-radius:3px;background:${bg2};overflow:hidden;margin:10px 0 4px}
.dp-bar>div{height:100%;background:${accent}}
.dp-file{display:flex;align-items:center;gap:8px;padding:7px 6px;border-radius:6px;cursor:pointer}
.dp-file:hover{background:${hover}}
.dp-file .dp-actions{visibility:hidden}
.dp-file:hover .dp-actions{visibility:visible}
.dp-file-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.dp-file-icon{width:28px;height:28px;border-radius:6px;background:${bg2};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:${fg2};flex:none;text-transform:uppercase}
.dp-path{font-family:var(--ds-font-family-code, ui-monospace, monospace);font-size:12px;color:${fg2};word-break:break-all}
.dp-menu{position:relative}
.dp-menu-list{position:absolute;right:0;top:calc(100% + 4px);background:${bg1};border:1px solid ${line};border-radius:10px;padding:4px;min-width:180px;z-index:20;box-shadow:0 8px 24px rgba(0,0,0,.12)}
.dp-menu-item{display:block;width:100%;text-align:left;padding:7px 10px;border:none;background:none;color:${fg};font:inherit;font-size:13px;border-radius:6px;cursor:pointer}
.dp-menu-item:hover{background:${hover}}
.dp-menu-item.dp-danger{color:${danger}}
.dp-overlay{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:1000;padding:24px}
.dp-dialog{background:${bg1};color:${fg};border-radius:14px;width:min(560px,100%);max-height:calc(100vh - 48px);overflow:auto;padding:22px 24px;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.dp-dialog.dp-wide{width:min(820px,100%)}
.dp-dialog-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
.dp-pre{white-space:pre-wrap;font-family:var(--ds-font-family-code, ui-monospace, monospace);font-size:12px;background:${bg2};border-radius:8px;padding:12px;max-height:60vh;overflow:auto;margin:12px 0 0}
.dp-radio{display:flex;gap:8px;align-items:center;font-size:13px;margin:6px 0;cursor:pointer}
`
