// Panel de la Jefatura de Finanzas (persona, no agente): casos escalados por el Agente de Finanzas con su expediente,
// topes de facultad editables y reporte de decisiones y excepciones. Solo presenta datos: no calcula importes.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fecha=v=>v?String(v).replace('T',' ').slice(0,16):'';

export function panelJefaturaFinanzas(panel,ultimo=null,ultimo3=null){
  if(!panel)return '<div class="card empty">Pulsa «Actualizar solicitudes» para cargar los casos de la Jefatura de Finanzas.</div>';
  const abiertos=panel.casos.filter(c=>c.estado!=='RESUELTA'),cerrados=panel.casos.filter(c=>c.estado==='RESUELTA');
  const caso=c=>`<article class="card staff-card"><div class="staff-meta"><strong>${esc(c.tipo)}</strong><span class="badge ${c.estado==='RESUELTA'?'success':'warn'}">${esc(c.estado)}</span></div>
    <p>${esc(c.motivo)} · nivel ${esc(c.nivel||'N4')} · escaló: ${esc(c.escalado_por||'—')}</p>
    ${c.expediente?`<details><summary>Expediente armado por el agente</summary><pre class="footnote">${esc(JSON.stringify(c.expediente,null,2))}</pre></details>`:''}
    ${c.estado!=='RESUELTA'?`<div class="staff-actions" data-fin-caso="${esc(c.id)}"><label class="field comment">Motivo de la decisión<input data-fin-comentario maxlength="500" placeholder="Obligatorio"/></label>
      <button class="btn primary" data-fin-decidir="APROBAR" data-id="${esc(c.id)}">Aprobar</button><button class="btn danger" data-fin-decidir="RECHAZAR" data-id="${esc(c.id)}">Rechazar</button></div>`
      :`<p><strong>Decisión:</strong> ${esc(c.decision?.resolucion||'')} · ${esc(c.decidido_por||'')}</p>`}</article>`;
  const parametro=p=>`<tr><td><strong>${esc(p.clave)}</strong><br><span class="footnote">${esc(p.descripcion)}</span></td><td>${esc(p.flujo)}</td>
    <td>${p.tipo==='booleano'?`<select data-fin-param="${esc(p.clave)}"><option value="true" ${p.valor?'selected':''}>Sí</option><option value="false" ${!p.valor?'selected':''}>No</option></select>`
      :p.tipo==='opcion'?`<select data-fin-param="${esc(p.clave)}">${p.opciones.map(o=>`<option ${o===p.valor?'selected':''}>${esc(o)}</option>`).join('')}</select>`
      :`<input data-fin-param="${esc(p.clave)}" type="number" min="0" step="any" value="${esc(p.valor)}" style="width:110px"/>`}
      ${p.ajustado?`<span class="footnote">(defecto ${esc(p.defecto)})</span>`:''}</td><td><button class="btn secondary" data-fin-guardar="${esc(p.clave)}">Guardar</button></td></tr>`;
  const ev=e=>`<tr><td>${fecha(e.creado_en)}</td><td>${esc(e.evento)}</td><td>${esc(e.actor)}</td><td>${esc(e.accion)}</td><td class="footnote">${esc(e.detalle?.regla||'')}</td><td>${e.evento==='DECISION_FINANZAS'&&/^Emitió NC-/.test(e.accion)?`<button class="btn outline" data-fin-revertir="NOTA_CREDITO" data-id="${esc(e.id_documento)}" data-pedido="${esc(e.id_pedido)}">Revertir</button>`:''}</td></tr>`;
  return `${fase2(ultimo)}${fase3(panel.egresos,ultimo3)}<h2 class="section-title">Casos escalados por el Agente de Finanzas (${abiertos.length} abiertos)</h2>
    ${abiertos.length?abiertos.map(caso).join(''):'<div class="card empty">No hay casos fuera de la facultad del agente.</div>'}
    <div class="toolbar"><button class="btn secondary" data-fin-abonos>Revisar abonos sin identificar</button></div>
    <h2 class="section-title">Topes de facultad y decisiones abiertas</h2>
    <div class="card"><table class="table"><thead><tr><th>Parámetro</th><th>Flujo</th><th>Valor</th><th></th></tr></thead><tbody>${panel.parametros.map(parametro).join('')}</tbody></table></div>
    <h2 class="section-title">Reporte de decisiones y excepciones</h2>
    <p class="footnote">${Object.entries(panel.reporte.conteo).map(([k,v])=>`${esc(k)}: ${v}`).join(' · ')||'Sin eventos aún.'}</p>
    <div class="card"><table class="table"><thead><tr><th>Hora</th><th>Evento</th><th>Actor</th><th>Acción</th><th>Regla</th><th></th></tr></thead><tbody>${panel.reporte.decisiones.slice(0,40).map(ev).join('')}</tbody></table></div>
    ${cerrados.length?`<h2 class="section-title">Casos resueltos</h2>${cerrados.slice(0,20).map(caso).join('')}`:''}`;
}

// Acciones del panel: devuelve el cuerpo para /api/finanzas o null si el clic no es de este panel.
export function accionFinanzas(el){
  if(el.dataset.finDecidir){const c=el.closest('[data-fin-caso]');return {accion:'decidir_caso',id_caso:el.dataset.id,decision:el.dataset.finDecidir,comentario:c.querySelector('[data-fin-comentario]').value};}
  if(el.dataset.finGuardar){const i=document.querySelector(`[data-fin-param="${CSS.escape(el.dataset.finGuardar)}"]`);return {accion:'fijar_parametro',clave:el.dataset.finGuardar,valor:i.value};}
  if(el.dataset.finRevertir){const motivo=prompt('Motivo de la reversión');if(!motivo)return null;return {accion:'revertir',tipo:el.dataset.finRevertir,id_documento:el.dataset.id,id_pedido:el.dataset.pedido||undefined,motivo};}
  if(el.dataset.finAbonos!==undefined)return {accion:'revisar_abonos'};
  return null;
}

// Fase 2: cartera (FIN-05), banco (FIN-07) y caja (FIN-12). Muestra el último resultado calculado por el agente.
const soles=n=>`S/ ${Number(n||0).toFixed(2)}`;
function fase2(u){
  const botones=`<div class="toolbar"><button class="btn secondary" data-fin-cartera>Revisar cartera y mora</button>
    <button class="btn secondary" data-fin-caja>Proyectar caja</button><button class="btn secondary" data-fin-extracto>Cargar extracto bancario (JSON)</button></div>`;
  if(!u)return `<h2 class="section-title">Cartera, banco y caja</h2>${botones}`;
  let cuerpo='';
  if(u.tipo==='cartera'){const t=u.r.antiguedad.tramos;cuerpo=`<p>Por cobrar ${soles(u.r.antiguedad.total)} · vencido ${soles(u.r.antiguedad.vencido)} · DSO ${u.r.indicadores.dso??'—'} días · cobro promedio ${u.r.indicadores.dias_cobro_promedio??'—'} días</p>
    <table class="table"><tr>${Object.keys(t).map(k=>`<th>${esc(k)}</th>`).join('')}</tr><tr>${Object.values(t).map(v=>`<td>${soles(v.saldo)} (${v.cuentas})</td>`).join('')}</tr></table>
    <p class="footnote">Recordatorios: ${u.r.recordatorios.length} · Mora: ${u.r.mora.map(m=>`${esc(m.id_cliente)} ${esc(m.accion)} (${m.dias_mora} d)`).join(', ')||'sin cambios'}</p>`;}
  if(u.tipo==='caja')cuerpo=`<p>Saldo inicial ${soles(u.r.saldo_inicial)} (${esc(u.r.origen_saldo_inicial)}) → ${soles(u.r.saldo_final)} al ${esc(u.r.hasta)}${u.r.alerta?` · <strong>⚠ ${esc(u.r.alerta.motivo)}</strong>`:''}</p>
    <table class="table"><tr><th>Fecha</th><th>Entradas</th><th>Salidas</th><th>Saldo</th><th>Origen</th></tr>${u.r.dias.map(d=>`<tr><td>${esc(d.fecha)}</td><td>${soles(d.entradas)}</td><td>${soles(d.salidas)}</td><td>${soles(d.saldo)}</td><td class="footnote">${d.movimientos.map(m=>esc(m.origen)).join(' · ')}</td></tr>`).join('')}</table>
    <p class="footnote">${esc(u.r.nota)}</p>`;
  if(u.tipo==='banco')cuerpo=`<p>Banco ${soles(u.r.total_banco)} · ERP ${soles(u.r.total_erp)} · diferencia ${soles(u.r.diferencia)} · control ${soles(u.r.control)}</p>
    <table class="table"><tr><th>Clase</th><th>Partidas</th><th>Puente</th></tr>${Object.keys(u.r.conteo).map(k=>`<tr><td>${esc(k)}</td><td>${u.r.conteo[k]}</td><td>${soles(u.r.puente[k])}</td></tr>`).join('')}</table>`;
  return `<h2 class="section-title">Cartera, banco y caja</h2>${botones}<div class="card">${cuerpo}</div>`;
}
export function accionFinanzasFase2(el){
  if(el.dataset.finCartera!==undefined)return {tipo:'cartera',body:{accion:'revisar_cartera'}};
  if(el.dataset.finCaja!==undefined){const s=prompt('Saldo de caja inicial (vacío = último extracto)','');if(s===null)return null;return {tipo:'caja',body:{accion:'proyectar_caja',saldo_inicial:s}};}
  if(el.dataset.finExtracto!==undefined){const t=prompt('Pega el extracto como JSON: [{"referencia":"OP-1","monto":600,"fecha":"2026-12-07"}]');if(!t)return null;
    let lineas;try{lineas=JSON.parse(t);}catch{alert('El JSON no es válido.');return null;}return {tipo:'banco',body:{accion:'conciliar_extracto',lineas,referencia:'EXT-'+new Date().toISOString().slice(0,10)}};}
  return null;
}

// Fase 3: egresos (FIN-10, 11, 15), contabilidad y cierre (FIN-13), indicadores (FIN-14) y revisión de líneas (FIN-02).
// Solo presenta lo que calculó el agente: no calcula importes. `egresos` es null si sql/09 aún no se ejecutó.
function fase3(e,u){
  const botones=`<div class="toolbar"><button class="btn secondary" data-fin3="demo">Caso demo de egresos (S13)</button><button class="btn secondary" data-fin3="lote">Proponer lote de pago</button>
    <button class="btn secondary" data-fin3="contabilizar">Contabilizar</button><button class="btn secondary" data-fin3="cierre">Preparar cierre</button>
    <button class="btn secondary" data-fin3="indicadores">Indicadores</button><button class="btn secondary" data-fin3="lineas">Revisar líneas de crédito</button></div>`;
  if(!e)return `<h2 class="section-title">Egresos, contabilidad e indicadores</h2><div class="card empty">Ejecuta sql/09_finanzas_fase3.sql para activar la Fase 3.</div>`;
  const prov=id=>e.proveedores.find(p=>p.id===id)?.razon_social||'—';
  const cxp=e.cxp.filter(c=>Number(c.saldo)>0),inc=e.facturas.filter(f=>f.estado==='INCIDENCIA');
  const lotes=e.lotes.filter(l=>l.estado==='AUTORIZADO'),cierres=e.cierres.filter(c=>c.estado==='PREPARADO');
  const tabla=(cab,filas)=>filas.length?`<table class="table"><tr>${cab.map(c=>`<th>${esc(c)}</th>`).join('')}</tr>${filas.join('')}</table>`:'<p class="footnote">Sin registros.</p>';
  let r='';
  if(u?.tipo==='indicadores'){const x=u.r;r=`<p>DSO ${x.cobranza.dso??'—'} d · cobro promedio ${x.cobranza.dias_cobro_promedio??'—'} d · de la constancia a la factura ${x.facturacion.dias_constancia_a_factura??'—'} d · casos abiertos ${x.respuesta.casos_abiertos} · líneas bajo el margen mínimo ${x.margen.bajo_minimo} · por pagar ${soles(x.pagar.cxp_total)} (vencido ${soles(x.pagar.cxp_vencido)})</p><p class="footnote">${esc(x.nota)}</p>`;}
  if(u?.tipo==='cierre'){const x=u.r;r=`<p><strong>Cierre ${esc(x.periodo)}:</strong> ${x.evaluacion.puede_firmarse?'listo para la firma':esc(x.evaluacion.motivos.join(' '))} · ventas ${soles(x.estados.resultados.ventas)} · utilidad bruta ${soles(x.estados.resultados.utilidad_bruta)} · flujo operativo ${soles(x.estados.flujo_efectivo.flujo_operativo)}</p>
    ${tabla(['Cuenta','Mayor','Auxiliar','Diferencia'],x.auxiliares.filas.map(f=>`<tr><td>${esc(f.cuenta)} ${esc(f.nombre)}</td><td>${soles(f.mayor)}</td><td>${soles(f.auxiliar)}</td><td>${soles(f.diferencia)}</td></tr>`))}`;}
  if(u?.tipo==='contabilizar')r=`<p>Asientos nuevos: ${u.r.creados} ${Object.entries(u.r.por_tipo).map(([k,v])=>`${esc(k)} ${v}`).join(' · ')} · bloqueados por periodo cerrado: ${u.r.bloqueados.length}</p>`;
  if(u?.tipo==='lote')r=`<p>${u.r.lote?`Autorizó el lote ${esc(u.r.lote.numero)} por ${soles(u.r.lote.total)}.`:'Nada que el agente pueda autorizar solo.'} ${u.r.caso?`Escaló a la Jefatura: ${esc(u.r.caso.motivo)}`:''}</p>`;
  if(u?.tipo==='lineas')r=`<p>Ofertas de aumento: ${u.r.ofertas.length} · sin cambio: ${u.r.sin_cambio.length}</p>`;
  if(u?.tipo==='demo')r=`<p>OC ${esc(u.r.oc)}: incidencia de ${soles(u.r.incidencia.importe_diferencia)} sin IGV; corregida y aprobada (CxP ${soles(u.r.cxp?.monto)}). ${esc(u.r.siguiente)}</p>`;
  return `<h2 class="section-title">Egresos, contabilidad e indicadores</h2>${botones}${r?`<div class="card">${r}</div>`:''}
    <div class="card"><strong>Cuentas por pagar (${cxp.length})</strong>${tabla(['Factura','Proveedor','Saldo','Vence','Estado'],cxp.map(c=>`<tr><td>${esc(c.numero)}</td><td>${esc(prov(c.id_proveedor))}</td><td>${soles(c.saldo)}</td><td>${esc(String(c.vencimiento).slice(0,10))}</td><td>${esc(c.estado)}</td></tr>`))}
    <strong>Facturas de proveedor en incidencia (${inc.length})</strong>${tabla(['Factura','Proveedor','Diferencia sin IGV','Motivo'],inc.map(f=>`<tr><td>${esc(f.numero)}</td><td>${esc(prov(f.id_proveedor))}</td><td>${soles(f.cotejo?.importe_diferencia)}</td><td class="footnote">${esc((f.cotejo?.diferencias||[]).map(d=>d.detalle).join('; '))}</td></tr>`))}
    <strong>Lotes de pago autorizados por aplicar (${lotes.length})</strong>${tabla(['Lote','Total','Autorizó',''],lotes.map(l=>`<tr><td>${esc(l.numero)}</td><td>${soles(l.total)}</td><td>${esc(l.autorizado_por)}</td><td><button class="btn secondary" data-fin3="aplicar" data-id="${esc(l.id)}">Aplicar pago del banco</button></td></tr>`))}
    <strong>Cierres preparados (${cierres.length})</strong>${tabla(['Periodo','Preparó',''],cierres.map(c=>`<tr><td>${esc(c.periodo)}</td><td>${esc(c.preparado_por)}</td><td><button class="btn primary" data-fin3="firmar" data-id="${esc(c.id)}">Firmar cierre</button></td></tr>`))}
    <strong>Últimos asientos</strong>${tabla(['Fecha','Tipo','Glosa'],e.asientos.slice(0,8).map(a=>`<tr><td>${esc(String(a.fecha).slice(0,10))}</td><td>${esc(a.tipo)}</td><td class="footnote">${esc(a.glosa)}</td></tr>`))}</div>`;
}
export function accionFinanzasFase3(el){
  const k=el.dataset.fin3;
  if(k===undefined)return null;
  if(k==='demo')return {tipo:'demo',body:{accion:'caso_demo_egresos'}};
  if(k==='lote'){const c=prompt('Caja disponible (S/). Vacío = último extracto','');if(c===null)return null;return {tipo:'lote',body:{accion:'proponer_lote',caja_disponible:c}};}
  if(k==='contabilizar')return {tipo:'contabilizar',body:{accion:'contabilizar'}};
  if(k==='cierre'){const p=prompt('Periodo a cerrar (AAAA-MM)',new Date().toISOString().slice(0,7));if(!p)return null;return {tipo:'cierre',body:{accion:'preparar_cierre',periodo:p}};}
  if(k==='indicadores')return {tipo:'indicadores',body:{accion:'indicadores'}};
  if(k==='lineas')return {tipo:'lineas',body:{accion:'revisar_lineas'}};
  if(k==='aplicar'){const ref=prompt('Referencia del banco (línea del extracto)','');if(ref===null)return null;return {tipo:'aplicar',body:{accion:'aplicar_pago',id_lote:el.dataset.id,referencia_banco:ref}};}
  if(k==='firmar')return {tipo:'firmar',body:{accion:'firmar_cierre',id_cierre:el.dataset.id}};
  return null;
}
