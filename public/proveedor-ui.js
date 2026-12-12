// Compras con jerarquía: cada paso lo hace quien corresponde y en su propia pantalla.
// · Proveedor (vista «Proveedor»): ingresa como un proveedor YA registrado por Finanzas y, en secciones separadas, ve sus datos,
//   mantiene su catálogo, ve sus órdenes de compra, envía facturas y ve sus pagos. No se da de alta a sí mismo ni cambia su cuenta.
// · Planeamiento (Plan de producción) y Mantenimiento: emiten órdenes de compra desde el catálogo; Mantenimiento solicita gastos.
// · Almacén: registra la recepción de lo comprado (segunda vía del cotejo).
// · Agente de Finanzas: alta de proveedores, cambio de cuenta, cotejo, pagos (ver finanzas-ui.js).
const tabla=(cab,arr,vacio='Sin registros.')=>arr.length?`<div class="table-wrap"><table class="data-table"><thead><tr>${cab.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${arr.map(f=>`<tr>${f.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:`<p class="rc-nota">${vacio}</p>`;
const campo=(n,t,tipo='text',extra='')=>`<label class="field">${t}<input name="${n}" type="${tipo}" step="any" required ${extra}></label>`;
const lista=(h,n,t,arr,txt)=>`<label class="field">${t}<select name="${n}">${arr.map(x=>`<option value="${h.esc(x.id)}">${h.esc(txt(x))}</option>`).join('')}</select></label>`;
const form=(h,accion,titulo,campos,boton=titulo)=>`<form class="card rc-bloque form-grid" data-compra="${accion}"><h2 class="wide">${h.esc(titulo)}</h2>${campos}<button type="submit" class="btn primary">${h.esc(boton)}</button></form>`;
const oculto=(n,v,h)=>`<input type="hidden" name="${n}" value="${h.esc(v)}">`;
const sinFase3='<div class="notice">Cargando. Si no aparece, ejecuta <code>sql/09_finanzas_fase3.sql</code> (y <code>sql/10_catalogo_proveedor.sql</code>) en Supabase.</div>';

// ---------- Portal del proveedor ----------
export const SECCIONES_PROVEEDOR={prov_datos:'Mis datos',prov_catalogo:'Mi catálogo',prov_ordenes:'Órdenes de compra',prov_facturas:'Mis facturas',prov_pagos:'Mis pagos'};
export function vistaProveedor(eg,sel,seccion,h){
  const titulo=h.head('🚚',`Portal del proveedor · ${SECCIONES_PROVEEDOR[seccion]||'Mis datos'}`,'Lo que ve un proveedor de Gloria. Simulación: no hay inicio de sesión real.');
  if(!eg)return titulo+sinFase3;
  if(!eg.proveedores.length)return titulo+'<div class="card empty">Aún no hay proveedores registrados. El alta la hace el Agente de Finanzas de Gloria (Personal de Gloria → Agentes → Agente de Finanzas → Maestro de proveedores).</div>';
  const p=eg.proveedores.find(x=>x.id===sel)||eg.proveedores[0];
  const ingreso=`<div class="client-bar card"><strong>Ingresar como:</strong><select id="selectProveedor" aria-label="Proveedor">${eg.proveedores.map(x=>`<option value="${h.esc(x.id)}" ${x.id===p.id?'selected':''}>${h.esc(x.razon_social)}</option>`).join('')}</select></div>`;
  const mias=a=>(a||[]).filter(x=>x.id_proveedor===p.id),oc=mias(eg.ordenes),fac=mias(eg.facturas);
  let cuerpo='';
  if(seccion==='prov_catalogo')cuerpo=`<section class="card rc-bloque"><h2>Productos y precios que ofreces a Gloria</h2>${tabla(['Producto','Precio sin IGV'],mias(eg.catalogo).map(c=>[h.esc(c.producto),h.money(c.precio_unitario)]),'Tu catálogo está vacío.')}
      <small class="rc-nota">Gloria compra al precio de tu catálogo: no se digita en la orden ni en la factura.</small></section>
    ${form(h,'catalogo','Añadir producto al catálogo',oculto('id_proveedor',p.id,h)+campo('producto','Producto')+campo('precio_unitario','Precio sin IGV','number','min="0.01"'),'Añadir producto')}`;
  else if(seccion==='prov_ordenes')cuerpo=`<section class="card rc-bloque"><h2>Órdenes de compra que te emitió Gloria</h2>${tabla(['Orden','Detalle','Cantidad','Precio sin IGV','Estado'],oc.map(o=>[h.esc(o.numero),h.esc(o.descripcion),o.cantidad,h.money(o.precio_unitario),h.esc(o.estado)]),'Aún no tienes órdenes de compra.')}</section>`;
  else if(seccion==='prov_facturas'){
    const incid=fac.filter(f=>f.estado==='INCIDENCIA');
    cuerpo=`<section class="card rc-bloque"><h2>Facturas enviadas</h2>${tabla(['Factura','Orden','Total','Estado','Observación','Documento'],fac.map(f=>[h.esc(f.numero),h.esc(oc.find(o=>o.id===f.id_oc)?.numero||'—'),h.money(f.total),h.esc(f.estado),h.esc((f.cotejo?.diferencias||[]).map(d=>d.detalle).join('; ')),h.button('Ver documento',`data-docprov="${h.esc(f.id)}"`,'outline')]),'Aún no enviaste facturas.')}
      ${incid.length?'<div class="notice warn">Tienes facturas en incidencia: no coinciden con la orden o con lo recibido. Envía una factura corregida e indica cuál reemplaza.</div>':''}</section>
    ${oc.length?form(h,'factura_proveedor','Enviar factura',oculto('id_proveedor',p.id,h)+lista(h,'id_oc','Orden de compra',oc,o=>`${o.numero} · ${o.descripcion}`)+campo('numero','Número de factura')+campo('cantidad','Cantidad facturada','number','min="1"')+campo('fecha','Fecha de emisión','date')+campo('vencimiento','Fecha de vencimiento','date')
      +(incid.length?`<label class="field">Corrige a<select name="reemplaza"><option value="">Ninguna</option>${incid.map(f=>`<option value="${h.esc(f.id)}">${h.esc(f.numero)}</option>`).join('')}</select></label>`:''),'Enviar factura')
      :'<div class="card empty">Solo puedes facturar contra una orden de compra de Gloria.</div>'}`;
  }
  else if(seccion==='prov_pagos')cuerpo=`<section class="card rc-bloque"><h2>Cuentas por cobrar a Gloria</h2>${tabla(['Factura','Monto','Saldo','Vence','Estado'],mias(eg.cxp).map(c=>[h.esc(c.numero),h.money(c.monto),h.money(c.saldo),h.day(c.vencimiento),h.esc(c.estado)]),'Aún no tienes facturas aprobadas.')}</section>
    <section class="card rc-bloque"><h2>Pagos recibidos</h2>${tabla(['Pago','Monto','Fecha','Operación'],mias(eg.pagos).map(x=>[h.esc(x.numero),h.money(x.monto),h.day(x.fecha),h.esc(x.referencia_banco||'—')]),'Aún no recibiste pagos.')}</section>`;
  else cuerpo=`<section class="card rc-bloque"><h2>Datos registrados en Gloria</h2><p><b>${h.esc(p.razon_social)}</b><br/>RUC: ${h.esc(p.ruc)}<br/>Cuenta bancaria (CCI): ${h.esc(p.cuenta_bancaria)} ${p.cuenta_verificada?h.badge('Verificada','success'):h.badge('Por verificar','warn')}<br/>Estado: ${h.esc(p.estado||'ACTIVO')}</p>
    <small class="rc-nota">Tu registro y cualquier cambio de cuenta bancaria los hace el área de Finanzas de Gloria. Por control antifraude, una cuenta nueva se verifica antes del siguiente pago.</small></section>`;
  return titulo+ingreso+cuerpo;
}

// ---------- Órdenes de compra por área (Planeamiento o Mantenimiento) ----------
export function ordenesDelArea(eg,h,origen){
  const area=origen==='MANTENIMIENTO'?'Mantenimiento':'Planeamiento';
  if(!eg)return `<h2 class="section-title">Compras de ${area}</h2>${sinFase3}`;
  const nombre=id=>eg.proveedores.find(p=>p.id===id)?.razon_social||'';
  const propias=eg.ordenes.filter(o=>o.origen===origen||(origen==='MANTENIMIENTO'&&o.origen==='GASTO'));
  const emitir=eg.catalogo?.length?form(h,'orden_compra',`Emitir orden de compra (${area})`,oculto('origen',origen,h)+lista(h,'id_item','Producto del catálogo',eg.catalogo,c=>`${nombre(c.id_proveedor)} · ${c.producto} · ${h.money(c.precio_unitario)}`)+campo('cantidad','Cantidad','number','min="1"'),'Emitir orden')
    :'<div class="card empty">Para comprar, el proveedor debe cargar antes su catálogo (Portal del proveedor → Mi catálogo).</div>';
  return `<h2 class="section-title">Compras de ${area}</h2><div class="rc-grid2"><section class="card rc-bloque"><h2>Órdenes emitidas por ${area}</h2>${tabla(['Orden','Proveedor','Detalle','Cantidad','Estado'],propias.map(o=>[h.esc(o.numero),h.esc(nombre(o.id_proveedor)),h.esc(o.descripcion),o.cantidad,h.esc(o.estado)]),'Sin órdenes.')}</section>${emitir}</div>`;
}
// FIN-15: Mantenimiento solicita el gasto; el Agente de Finanzas lo aprueba hasta su tope o lo escala.
export function solicitudGasto(eg,h){
  if(!eg?.proveedores.length)return '';
  const nombre=id=>eg.proveedores.find(p=>p.id===id)?.razon_social||'';
  return `<div class="rc-grid2"><section class="card rc-bloque"><h2>Solicitudes de gasto</h2>${tabla(['Concepto','Proveedor','Monto','Estado'],(eg.gastos||[]).map(g=>[h.esc(g.concepto),h.esc(nombre(g.id_proveedor)),h.money(g.monto),h.esc(g.estado)]),'Sin solicitudes.')}
    <small class="rc-nota">Hasta el tope la aprueba el Agente de Finanzas; sobre el tope decide la Jefatura de Finanzas.</small></section>
    ${form(h,'gasto','Solicitar gasto a Finanzas',lista(h,'id_proveedor','Proveedor',eg.proveedores,p=>p.razon_social)+campo('concepto','Concepto')+campo('monto','Monto con IGV (S/)','number','min="0.01"'),'Solicitar gasto')}</div>`;
}

// ---------- Recepción de compras (Agente de Almacén) ----------
export function recepcionCompras(eg,h){
  if(!eg)return `<h2 class="section-title">Recepción de compras</h2>${sinFase3}`;
  const nombre=id=>eg.proveedores.find(p=>p.id===id)?.razon_social||'';
  const abiertas=eg.ordenes.filter(o=>o.estado!=='CERRADA'&&Number(o.recibido||0)<Number(o.cantidad));
  return `<h2 class="section-title">Recepción de compras (segunda vía del cotejo)</h2><div class="rc-grid2"><section class="card rc-bloque"><h2>Órdenes por recibir</h2>${tabla(['Orden','Proveedor','Detalle','Pedido','Recibido'],abiertas.map(o=>[h.esc(o.numero),h.esc(nombre(o.id_proveedor)),h.esc(o.descripcion),o.cantidad,Number(o.recibido||0)]),'No hay órdenes por recibir.')}</section>
    ${abiertas.length?form(h,'recepcion_compra','Registrar recepción',lista(h,'id_oc','Orden',abiertas,o=>`${o.numero} · ${o.descripcion}`)+campo('cantidad','Cantidad recibida','number','min="1"')+campo('recibido_por','Recibido por'),'Registrar recepción'):''}</div>`;
}


// ---------- Documento: factura de proveedor (ventana emergente) ----------
export function documentoFacturaProveedor(id,eg,h){
  const f=(eg?.facturas||[]).find(x=>x.id===id);if(!f)return null;
  const pr=eg.proveedores.find(x=>x.id===f.id_proveedor)||{},oc=eg.ordenes.find(x=>x.id===f.id_oc)||{};
  const dif=(f.cotejo?.diferencias||[]).map(d=>d.detalle);
  const html=`<div class="doc-factura">
    <div class="doc-cab"><div><h3>${h.esc(pr.razon_social||'Proveedor')}</h3><small>RUC: ${h.esc(pr.ruc||'—')} · Documento sintético de demostración</small></div>
    <div class="doc-num"><b>FACTURA</b><br/><span>${h.esc(f.numero)}</span><br/><small>Emisión: ${h.day(f.fecha)}</small></div></div>
    <p><b>Cliente:</b> Leche Gloria S.A. · <b>Orden de compra:</b> ${h.esc(oc.numero||'—')} ${oc.descripcion?`(${h.esc(oc.descripcion)})`:''}<br/><b>Vence:</b> ${h.day(f.vencimiento)} · <b>Estado:</b> ${h.esc(f.estado)}</p>
    ${tabla(['Detalle','Cantidad','Precio sin IGV','Importe'],[[h.esc(oc.descripcion||'—'),f.cantidad,h.money(f.precio_unitario),h.money(f.subtotal)]])}
    <p style="text-align:right">Subtotal ${h.money(f.subtotal)} · IGV ${h.money(f.igv)} · <b>Total ${h.money(f.total)}</b></p>
    ${dif.length?`<div class="notice warn"><b>Observación del cotejo:</b> ${h.esc(dif.join('; '))}</div>`:''}
    <small class="footnote">Documento sintético: no es un comprobante electrónico con validez tributaria.</small></div>`;
  return {titulo:`Factura ${f.numero}`,html};
}
