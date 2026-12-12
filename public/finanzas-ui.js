// Finanzas tiene DOS actores distintos y cada uno su pantalla:
// · Agente de Finanzas (menú Agentes → Agente de Finanzas): opera. Factura, cobra lo que el cliente paga, revisa la cartera,
//   concilia el banco, proyecta la caja, coteja facturas de proveedor, arma lotes de pago y contabiliza. Decide solo dentro de
//   su facultad y escala lo demás.
// · Jefatura de Finanzas (persona, pestaña «Jefatura de Finanzas»): NO opera. Decide los casos escalados, firma el cierre,
//   fija los topes y supervisa (solo lectura) lo que hizo el agente; puede revertir una decisión suya.
// Estas vistas solo presentan datos ya calculados por el backend: no calculan importes.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fecha=v=>v?String(v).replace('T',' ').slice(0,16):'';
const dia=v=>v?String(v).slice(0,10):'—';
const soles=n=>`S/ ${Number(n||0).toFixed(2)}`;
const tabla=(cab,filas,vacio='Sin registros.')=>filas.length?`<div class="table-wrap"><table class="data-table"><thead><tr>${cab.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`:`<p class="footnote">${esc(vacio)}</p>`;
const formulario=(accion,titulo,campos,boton=titulo)=>`<form class="form-grid fin-form" data-compra="${accion}"><strong class="wide">${esc(titulo)}</strong>${campos}<button type="submit" class="btn primary">${esc(boton)}</button></form>`;
const campo=(n,t,tipo='text',extra='')=>`<label class="field">${esc(t)}<input name="${n}" type="${tipo}" step="any" required ${extra}></label>`;

// ======================= JEFATURA DE FINANZAS (persona) =======================
export function panelJefaturaFinanzas(panel){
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
  // Supervisión: la Jefatura ve lo que hizo el agente y puede revertir una NC; no ejecuta las operaciones del agente.
  const ev=e=>`<tr><td>${fecha(e.creado_en)}</td><td>${esc(e.evento)}</td><td>${esc(e.actor)}</td><td>${esc(e.accion)}</td><td class="footnote">${esc(e.detalle?.regla||'')}</td><td>${e.evento==='DECISION_FINANZAS'&&/^Emitió NC-/.test(e.accion)?`<button class="btn outline" data-fin-revertir="NOTA_CREDITO" data-id="${esc(e.id_documento)}" data-pedido="${esc(e.id_pedido)}">Revertir</button>`:''}</td></tr>`;
  const cierres=(panel.egresos?.cierres||[]).filter(c=>c.estado==='PREPARADO');
  return `<h2 class="section-title">Casos escalados por el Agente de Finanzas (${abiertos.length} por decidir)</h2>
    ${abiertos.length?abiertos.map(caso).join(''):'<div class="card empty">No hay casos fuera de la facultad del agente.</div>'}
    ${panel.egresos?`<h2 class="section-title">Cierres contables por firmar (${cierres.length})</h2>
    <div class="card">${tabla(['Periodo','Preparó','Resultado',''],cierres.map(c=>`<tr><td>${esc(c.periodo)}</td><td>${esc(c.preparado_por)}</td><td class="footnote">${c.resultado?.evaluacion?.puede_firmarse?'Listo para la firma':esc((c.resultado?.evaluacion?.motivos||[]).join(' '))}</td><td><button class="btn primary" data-fin3="firmar" data-id="${esc(c.id)}">Firmar cierre</button></td></tr>`),'El agente aún no preparó ningún cierre.')}
    <p class="footnote">El agente prepara el cierre; solo una persona lo firma.</p></div>`:''}
    <h2 class="section-title">Topes de facultad del agente y decisiones abiertas</h2>
    <div class="card"><table class="table"><thead><tr><th>Parámetro</th><th>Flujo</th><th>Valor</th><th></th></tr></thead><tbody>${panel.parametros.map(parametro).join('')}</tbody></table></div>
    <h2 class="section-title">Supervisión: decisiones y excepciones del agente (solo lectura)</h2>
    <p class="footnote">${Object.entries(panel.reporte.conteo).map(([k,v])=>`${esc(k)}: ${v}`).join(' · ')||'Sin eventos aún.'}</p>
    <div class="card"><table class="table"><thead><tr><th>Hora</th><th>Evento</th><th>Actor</th><th>Acción</th><th>Regla</th><th></th></tr></thead><tbody>${panel.reporte.decisiones.slice(0,40).map(ev).join('')}</tbody></table></div>
    ${cerrados.length?`<h2 class="section-title">Casos resueltos</h2>${cerrados.slice(0,20).map(caso).join('')}`:''}`;
}

// Clics de la Jefatura: decidir un caso, guardar un tope, revertir. Devuelve el cuerpo para /api/finanzas o null.
export function accionFinanzas(el){
  if(el.dataset.finDecidir){const c=el.closest('[data-fin-caso]');return {accion:'decidir_caso',id_caso:el.dataset.id,decision:el.dataset.finDecidir,comentario:c.querySelector('[data-fin-comentario]').value};}
  if(el.dataset.finGuardar){const i=document.querySelector(`[data-fin-param="${CSS.escape(el.dataset.finGuardar)}"]`);return {accion:'fijar_parametro',clave:el.dataset.finGuardar,valor:i.value};}
  if(el.dataset.finRevertir){const motivo=prompt('Motivo de la reversión');if(!motivo)return null;return {accion:'revertir',tipo:el.dataset.finRevertir,id_documento:el.dataset.id,id_pedido:el.dataset.pedido||undefined,motivo};}
  if(el.dataset.finAbonos!==undefined)return {accion:'revisar_abonos'};
  return null;
}

// ======================= AGENTE DE FINANZAS (operación) =======================
// panel: el de /api/finanzas; u2/u3: último resultado calculado (cartera/caja/banco y egresos).
export function vistaAgenteFinanzas(panel,u2,u3){
  if(!panel)return '<div class="card empty">Cargando las operaciones del Agente de Finanzas...</div>';
  const casos=(panel.casos_agente||[]).filter(c=>c.estado!=='RESUELTA');
  return `${cuentasPorCobrar(panel.cobranza,u2)}${cartera(u2)}${egresos(panel.egresos,u3)}
    <h2 class="section-title">Casos que el agente está resolviendo (${casos.length})</h2>
    <div class="card">${tabla(['Tipo','Motivo','Estado'],casos.map(c=>`<tr><td>${esc(c.tipo)}</td><td>${esc(c.motivo)}</td><td>${esc(c.estado)}</td></tr>`),'Ninguno: lo que excede su facultad está en la Jefatura de Finanzas.')}</div>
    <div class="rc-regla"><b>Decide solo:</b> dentro de los topes que fija la Jefatura de Finanzas. <b>Escala a:</b> Jefatura de Finanzas, con el expediente armado.</div>`;
}

// Cuentas por cobrar: todas las facturas a clientes con su saldo, mora y promesa. El cobro lo hace el cliente (o llega del banco); aquí solo se ve y se gestiona.
function cuentasPorCobrar(c,u){
  if(!c)return '';
  const f=c.filas,r=c.resumen;
  const msg=u?.tipo==='promesa'?`<div class="card"><p>Promesa registrada para el ${esc(dia(u.r.promesa?.fecha_promesa))}. No cambia el vencimiento ni la deuda: solo la proyección de caja.</p></div>`
    :u?.tipo==='prorroga'?`<div class="card"><p>${u.r.caso?`Escaló a la Jefatura de Finanzas: ${esc(u.r.caso.motivo)}`:`Prórroga concedida: nuevo vencimiento ${esc(u.r.vencimiento_nuevo||'')}.`}</p></div>`:'';
  const ult=(c.cobros||[])[0];
  const aviso=ult?`<div class="notice" style="background:var(--greenbg);color:var(--green);border-color:#b7e8cd;margin:10px 0">✅ <b>Cobro registrado:</b> ${esc(ult.cliente||'El cliente')} pagó ${soles(ult.monto)} a la factura ${esc(ult.factura||'—')} (${dia(ult.fecha)}). ${ult.cobrada?'La factura quedó <b>cobrada</b>.':`Saldo pendiente: ${soles(ult.saldo)}.`}${c.cobros.length>1?` <small>Hay ${c.cobros.length-1} cobro(s) anterior(es) en la tabla de abajo.</small>`:''}</div>`:'';
  const estado=x=>x.estado==='COBRADA'?'COBRADA':x.dias_mora>0?`VENCIDA ${x.dias_mora} d`:x.saldo<x.monto?'PARCIAL':'AL DÍA';
  return `<h2 class="section-title">Cuentas por cobrar</h2>
    <div class="rc-strip card"><span><b>Por cobrar:</b> ${soles(r.por_cobrar)}</span><span><b>Vencido:</b> ${soles(r.vencido)}</span><span><b>Facturas abiertas:</b> ${r.facturas_abiertas}</span><span><b>Al:</b> ${esc(c.hoy)}</span></div>${aviso}${msg}
    <section class="card rc-bloque"><h2>Facturas a clientes (${f.length})</h2>${tabla(['Factura','Cliente','Vence','Total','Saldo','Estado','Promesa de pago',''],f.map(x=>`<tr><td>${esc(x.numero)}</td><td>${esc(x.cliente)}</td><td>${dia(x.vencimiento)}</td><td>${soles(x.monto)}</td><td>${soles(x.saldo)}</td><td>${esc(estado(x))}${Number(x.saldo)>0&&!x.dias_mora?'<br/><small class="footnote">Esperando el pago del cliente</small>':''}</td><td>${x.promesa?`${dia(x.promesa.fecha)}`:'—'}</td><td>${Number(x.saldo)>0?`<button class="btn outline" data-fin-promesa="${esc(x.id)}">Registrar promesa</button> <button class="btn outline" data-fin-prorroga="${esc(x.id)}">Prórroga</button>`:''}</td></tr>`),'Todavía no hay facturas a clientes. Se emiten desde el pedido: «Facturar lo entregado».')}</section>
    <section class="card rc-bloque"><h2>Cobros registrados (${(c.cobros||[]).length})</h2>${tabla(['Fecha','Cliente','Factura','Monto','Saldo de la factura','Referencia'],(c.cobros||[]).map(x=>`<tr><td>${dia(x.fecha)}</td><td>${esc(x.cliente||'—')}</td><td>${esc(x.factura||'—')}</td><td>${soles(x.monto)}</td><td>${x.cobrada?'COBRADA':soles(x.saldo)}</td><td>${esc(x.referencia||'—')}</td></tr>`),'Todavía ningún cliente ha pagado.')}</section>
    <section class="card rc-bloque"><h2>Abonos por identificar (${c.por_identificar.length})</h2>${tabla(['Referencia','Titular','Monto','Fecha'],c.por_identificar.map(a=>`<tr><td>${esc(a.referencia||'—')}</td><td>${esc(a.titular||'—')}</td><td>${soles(a.monto)}</td><td>${dia(a.fecha)}</td></tr>`),'No hay abonos sin identificar.')}</section>`;
}

// FIN-05, FIN-06, FIN-07 y FIN-12: cartera, abonos, banco y caja.
function cartera(u){
  const botones=`<div class="toolbar"><button class="btn secondary" data-fin-cartera>Revisar cartera y mora</button><button class="btn secondary" data-fin-abonos>Revisar abonos sin identificar</button>
    <button class="btn secondary" data-fin-caja>Proyectar caja</button><button class="btn secondary" data-fin-extracto>Conciliar extracto bancario (JSON)</button></div>`;
  let cuerpo='';
  if(u?.tipo==='cartera'){const t=u.r.antiguedad.tramos;cuerpo=`<p>Por cobrar ${soles(u.r.antiguedad.total)} · vencido ${soles(u.r.antiguedad.vencido)} · DSO ${u.r.indicadores.dso??'—'} días · cobro promedio ${u.r.indicadores.dias_cobro_promedio??'—'} días</p>
    <table class="table"><tr>${Object.keys(t).map(k=>`<th>${esc(k)}</th>`).join('')}</tr><tr>${Object.values(t).map(v=>`<td>${soles(v.saldo)} (${v.cuentas})</td>`).join('')}</tr></table>
    <p class="footnote">Recordatorios: ${u.r.recordatorios.length} · Mora: ${u.r.mora.map(m=>`${esc(m.id_cliente)} ${esc(m.accion)} (${m.dias_mora} d)`).join(', ')||'sin cambios'}</p>`;}
  if(u?.tipo==='caja')cuerpo=`<p>Saldo inicial ${soles(u.r.saldo_inicial)} (${esc(u.r.origen_saldo_inicial)}) → ${soles(u.r.saldo_final)} al ${esc(u.r.hasta)}${u.r.alerta?` · <strong>⚠ ${esc(u.r.alerta.motivo)}</strong>`:''}</p>
    <table class="table"><tr><th>Fecha</th><th>Entradas</th><th>Salidas</th><th>Saldo</th><th>Origen</th></tr>${u.r.dias.map(d=>`<tr><td>${esc(d.fecha)}</td><td>${soles(d.entradas)}</td><td>${soles(d.salidas)}</td><td>${soles(d.saldo)}</td><td class="footnote">${d.movimientos.map(m=>esc(m.origen)).join(' · ')}</td></tr>`).join('')}</table>
    <p class="footnote">${esc(u.r.nota)}</p>`;
  if(u?.tipo==='banco')cuerpo=`<p>Banco ${soles(u.r.total_banco)} · ERP ${soles(u.r.total_erp)} · diferencia ${soles(u.r.diferencia)} · control ${soles(u.r.control)}</p>
    <table class="table"><tr><th>Clase</th><th>Partidas</th><th>Puente</th></tr>${Object.keys(u.r.conteo).map(k=>`<tr><td>${esc(k)}</td><td>${u.r.conteo[k]}</td><td>${soles(u.r.puente[k])}</td></tr>`).join('')}</table>`;
  return `<h2 class="section-title">Cartera, banco y caja</h2>${botones}${cuerpo?`<div class="card">${cuerpo}</div>`:''}`;
}
export function accionFinanzasFase2(el){
  if(el.dataset.finPromesa!==undefined){const fch=prompt('¿Para qué fecha promete pagar el cliente? (AAAA-MM-DD)','');if(!fch)return null;return {tipo:'promesa',body:{accion:'promesa_pago',id_cxc:el.dataset.finPromesa,fecha:fch}};}
  if(el.dataset.finProrroga!==undefined){const d=prompt('¿Cuántos días de prórroga? (el agente concede hasta el tope, una vez por factura)','7');if(!d)return null;const m=prompt('Motivo de la prórroga','');if(!m)return null;return {tipo:'prorroga',body:{accion:'prorroga',id_cxc:el.dataset.finProrroga,dias:d,motivo:m}};}
  if(el.dataset.finCartera!==undefined)return {tipo:'cartera',body:{accion:'revisar_cartera'}};
  if(el.dataset.finCaja!==undefined){const s=prompt('Saldo de caja inicial (vacío = último extracto)','');if(s===null)return null;return {tipo:'caja',body:{accion:'proyectar_caja',saldo_inicial:s}};}
  if(el.dataset.finExtracto!==undefined){const t=prompt('Pega el extracto como JSON: [{"referencia":"OP-1","monto":600,"fecha":"2026-12-07"}]');if(!t)return null;
    let lineas;try{lineas=JSON.parse(t);}catch{alert('El JSON no es válido.');return null;}return {tipo:'banco',body:{accion:'conciliar_extracto',lineas,referencia:'EXT-'+new Date().toISOString().slice(0,10)}};}
  return null;
}

// FIN-10, FIN-11, FIN-13, FIN-14: proveedores y cuentas por pagar, pagos, contabilidad e indicadores.
function egresos(e,u){
  if(!e)return `<h2 class="section-title">Proveedores, pagos y contabilidad</h2><div class="card empty">Ejecuta sql/09_finanzas_fase3.sql para activar la Fase 3.</div>`;
  const prov=id=>e.proveedores.find(p=>p.id===id)?.razon_social||'—';
  const cxp=e.cxp.filter(c=>Number(c.saldo)>0),inc=e.facturas.filter(f=>f.estado==='INCIDENCIA');
  const lotes=e.lotes.filter(l=>l.estado==='AUTORIZADO');
  let r='';
  if(u?.tipo==='indicadores'){const x=u.r;r=`<p>DSO ${x.cobranza.dso??'—'} d · cobro promedio ${x.cobranza.dias_cobro_promedio??'—'} d · de la constancia a la factura ${x.facturacion.dias_constancia_a_factura??'—'} d · casos abiertos ${x.respuesta.casos_abiertos} · líneas bajo el margen mínimo ${x.margen.bajo_minimo} · por pagar ${soles(x.pagar.cxp_total)} (vencido ${soles(x.pagar.cxp_vencido)})</p><p class="footnote">${esc(x.nota)}</p>`;}
  if(u?.tipo==='cierre'){const x=u.r;r=`<p><strong>Cierre ${esc(x.periodo)}:</strong> ${x.evaluacion.puede_firmarse?'listo; pasó a la Jefatura de Finanzas para la firma':esc(x.evaluacion.motivos.join(' '))} · ventas ${soles(x.estados.resultados.ventas)} · utilidad bruta ${soles(x.estados.resultados.utilidad_bruta)} · flujo operativo ${soles(x.estados.flujo_efectivo.flujo_operativo)}</p>
    ${tabla(['Cuenta','Mayor','Auxiliar','Diferencia'],x.auxiliares.filas.map(f=>`<tr><td>${esc(f.cuenta)} ${esc(f.nombre)}</td><td>${soles(f.mayor)}</td><td>${soles(f.auxiliar)}</td><td>${soles(f.diferencia)}</td></tr>`))}`;}
  if(u?.tipo==='contabilizar')r=`<p>Asientos nuevos: ${u.r.creados} ${Object.entries(u.r.por_tipo).map(([k,v])=>`${esc(k)} ${v}`).join(' · ')} · bloqueados por periodo cerrado: ${u.r.bloqueados.length}</p>`;
  if(u?.tipo==='lote')r=`<p>${u.r.lote?`Autorizó el lote ${esc(u.r.lote.numero)} por ${soles(u.r.lote.total)}.`:'Nada que el agente pueda autorizar solo.'} ${u.r.caso?`Escaló a la Jefatura de Finanzas: ${esc(u.r.caso.motivo)}`:''}</p>`;
  if(u?.tipo==='lineas')r=`<p>Ofertas de aumento: ${u.r.ofertas.length} · sin cambio: ${u.r.sin_cambio.length}</p>`;
  if(u?.tipo==='demo')r=`<p>OC ${esc(u.r.oc)}: incidencia de ${soles(u.r.incidencia.importe_diferencia)} sin IGV; corregida y aprobada (CxP ${soles(u.r.cxp?.monto)}). ${esc(u.r.siguiente)}</p>`;
  if(u?.tipo==='aplicar')r=`<p>Lote ${esc(u.r.lote)} aplicado: ${u.r.pagos.length} pago(s).</p>`;
  if(u?.tipo==='diferencia')r=`<p>Excepción enviada a la Jefatura de Finanzas: ${esc(u.r.caso?.motivo||'')}</p>`;
  const opProv=e.proveedores.map(p=>`<option value="${esc(p.id)}">${esc(p.razon_social)}</option>`).join('');
  return `<h2 class="section-title">Proveedores y cuentas por pagar</h2>
    <div class="toolbar"><button class="btn secondary" data-fin3="lote">Proponer lote de pago</button><button class="btn outline" data-fin3="demo">Cargar caso demo de egresos (S13)</button></div>
    ${r?`<div class="card">${r}</div>`:''}
    <div class="rc-grid2"><section class="card rc-bloque"><h2>Cuentas por pagar (${cxp.length})</h2>${tabla(['Factura','Proveedor','Saldo','Vence','Estado'],cxp.map(c=>`<tr><td>${esc(c.numero)}</td><td>${esc(prov(c.id_proveedor))}</td><td>${soles(c.saldo)}</td><td>${dia(c.vencimiento)}</td><td>${esc(c.estado)}</td></tr>`),'Nada por pagar.')}
      <h2>Lotes autorizados, por aplicar (${lotes.length})</h2>${tabla(['Lote','Total','Autorizó',''],lotes.map(l=>`<tr><td>${esc(l.numero)}</td><td>${soles(l.total)}</td><td>${esc(l.autorizado_por)}</td><td><button class="btn secondary" data-fin3="aplicar" data-id="${esc(l.id)}">Aplicar pago del banco</button></td></tr>`),'Sin lotes por aplicar.')}</section>
    <section class="card rc-bloque"><h2>Facturas de proveedores (${e.facturas.length})</h2>${tabla(['Factura','Proveedor','Total','Estado',''],e.facturas.map(f=>`<tr><td>${esc(f.numero)}</td><td>${esc(prov(f.id_proveedor))}</td><td>${soles(f.total)}</td><td>${esc(f.estado)}</td><td><button class="btn outline" data-docprov="${esc(f.id)}">Ver documento</button></td></tr>`),'Ningún proveedor ha enviado facturas todavía.')}</section>
    <section class="card rc-bloque"><h2>Facturas de proveedor en incidencia (${inc.length})</h2>${tabla(['Factura','Proveedor','Diferencia sin IGV','Motivo',''],inc.map(f=>`<tr><td>${esc(f.numero)}</td><td>${esc(prov(f.id_proveedor))}</td><td>${soles(f.cotejo?.importe_diferencia)}</td><td class="footnote">${esc((f.cotejo?.diferencias||[]).map(d=>d.detalle).join('; '))}</td><td><button class="btn outline" data-fin3="diferencia" data-id="${esc(f.id)}">Pedir excepción a la Jefatura</button></td></tr>`),'Ninguna: todas cuadran con la OC y la recepción.')}
      <p class="footnote">El agente pide la corrección al proveedor. Aprobar una diferencia fuera de tolerancia solo lo decide la Jefatura de Finanzas.</p></section></div>
    <h2 class="section-title">Maestro de proveedores</h2>
    <div class="rc-grid2"><section class="card rc-bloque">${tabla(['Proveedor','RUC','Cuenta (CCI)','Verificada'],e.proveedores.map(p=>`<tr><td>${esc(p.razon_social)}</td><td>${esc(p.ruc)}</td><td>${esc(p.cuenta_bancaria)}</td><td>${p.cuenta_verificada?'Sí':'No: su próximo pago escala'}</td></tr>`),'Aún no hay proveedores registrados.')}</section>
    <section class="card rc-bloque">${formulario('proveedor','Registrar proveedor',campo('razon_social','Razón social')+campo('ruc','RUC (11 dígitos)','text','pattern="[0-9]{11}" maxlength="11"')+campo('cuenta_bancaria','Cuenta bancaria (CCI)'))}
      ${e.proveedores.length?formulario('cuenta_proveedor','Cambiar cuenta bancaria',`<label class="field">Proveedor<select name="id_proveedor">${opProv}</select></label>`+campo('cuenta_bancaria','Nueva cuenta (CCI)'),'Cambiar cuenta'):''}
      <p class="footnote">El alta y el cambio de cuenta los hace Finanzas, no el proveedor. Una cuenta nueva queda sin verificar y su primer pago lo autoriza la Jefatura.</p></section></div>
    <h2 class="section-title">Contabilidad e indicadores</h2>
    <div class="toolbar"><button class="btn secondary" data-fin3="contabilizar">Contabilizar</button><button class="btn secondary" data-fin3="cierre">Preparar cierre del periodo</button>
      <button class="btn secondary" data-fin3="indicadores">Indicadores</button><button class="btn secondary" data-fin3="lineas">Revisar líneas de crédito</button></div>
    <div class="card"><strong>Últimos asientos</strong>${tabla(['Fecha','Tipo','Glosa'],e.asientos.slice(0,8).map(a=>`<tr><td>${dia(a.fecha)}</td><td>${esc(a.tipo)}</td><td class="footnote">${esc(a.glosa)}</td></tr>`),'Aún no hay asientos.')}</div>`;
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
  if(k==='diferencia'){const m=prompt('¿Por qué debería aprobarse la factura con la diferencia? (lo decide la Jefatura)');if(!m)return null;return {tipo:'diferencia',body:{accion:'aprobar_diferencia',id_factura:el.dataset.id,motivo:m}};}
  if(k==='firmar')return {tipo:'firmar',body:{accion:'firmar_cierre',id_cierre:el.dataset.id}};
  return null;
}
