// Portal del proveedor y registro interno de compras. No pasa por Jefatura ni por el Agente Comercial.
const filas=(h,cab,arr)=>arr.length?`<div class="table-wrap"><table class="data-table"><thead><tr>${cab.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${arr.map(f=>`<tr>${f.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:'<p class="rc-nota">Sin registros.</p>';
const campo=(n,t,tipo='text')=>`<label class="field">${t}<input name="${n}" type="${tipo}" step="any" required></label>`;
const lista=(h,n,t,arr,txt)=>`<label class="field">${t}<select name="${n}">${arr.map(x=>`<option value="${h.esc(x.id)}">${h.esc(txt(x))}</option>`).join('')}</select></label>`;
const form=(h,accion,titulo,campos)=>`<form class="card rc-bloque form-grid" data-compra="${accion}"><h2>${titulo}</h2>${campos}<button type="submit" class="btn primary">${titulo}</button></form>`;

export function vistaProveedor(eg,sel,h){
  if(!eg)return '<p class="notice">Cargando. Si no aparece, ejecuta sql/09_finanzas_fase3.sql en Supabase.</p>';
  const p=eg.proveedores.find(x=>x.id===sel)||eg.proveedores[0];
  const alta=form(h,'proveedor','Registrar proveedor',campo('razon_social','Razón social')+campo('ruc','RUC')+campo('cuenta_bancaria','Cuenta bancaria'));
  if(!p)return `<h1>Portal del proveedor</h1>${alta}`;
  const mias=a=>a.filter(x=>x.id_proveedor===p.id),oc=mias(eg.ordenes),fac=mias(eg.facturas);
  const incid=fac.filter(f=>f.estado==='INCIDENCIA');
  return `<h1>Portal del proveedor</h1><label class="field">Proveedor<select id="selectProveedor">${eg.proveedores.map(x=>`<option value="${h.esc(x.id)}" ${x.id===p.id?'selected':''}>${h.esc(x.razon_social)}</option>`).join('')}</select></label>
  <section class="card rc-bloque"><h2>Tu catálogo</h2>${filas(h,['Producto','Precio sin IGV'],mias(eg.catalogo||[]).map(c=>[h.esc(c.producto),h.money(c.precio_unitario)]))}</section>
  ${form(h,'catalogo','Añadir producto',`<input type="hidden" name="id_proveedor" value="${h.esc(p.id)}">`+campo('producto','Producto')+campo('precio_unitario','Precio sin IGV','number'))}
  <section class="card rc-bloque"><h2>Órdenes de compra recibidas</h2>${filas(h,['Orden','Detalle','Cantidad','Precio sin IGV'],oc.map(o=>[h.esc(o.numero),h.esc(o.descripcion),o.cantidad,h.money(o.precio_unitario)]))}</section>
  <section class="card rc-bloque"><h2>Tus facturas</h2>${filas(h,['Factura','Total','Estado'],fac.map(f=>[h.esc(f.numero),h.money(f.total),h.esc(f.estado)]))}</section>
  <section class="card rc-bloque"><h2>Tus pagos</h2>${filas(h,['Cuenta','Monto','Saldo','Vence'],mias(eg.cxp).map(c=>[h.esc(c.numero),h.money(c.monto),h.money(c.saldo),h.day(c.vencimiento)]))}</section>
  ${oc.length?form(h,'factura_proveedor','Enviar factura',`<input type="hidden" name="id_proveedor" value="${h.esc(p.id)}">`+lista(h,'id_oc','Orden',oc,o=>o.numero)+campo('numero','Número de factura')+campo('cantidad','Cantidad','number')+campo('fecha','Fecha','date')+campo('vencimiento','Vence','date')+(incid.length?`<label class="field">Corrige a<select name="reemplaza"><option value="">Ninguna</option>${incid.map(f=>`<option value="${h.esc(f.id)}">${h.esc(f.numero)}</option>`).join('')}</select></label>`:'')):''}
  ${alta}`;
}
export function comprasInternas(eg,h){
  if(!eg?.proveedores.length)return '';
  const nombre=id=>eg.proveedores.find(p=>p.id===id)?.razon_social||'';
  return (eg.catalogo?.length?form(h,'orden_compra','Emitir orden de compra',lista(h,'id_item','Producto del catálogo',eg.catalogo,c=>`${nombre(c.id_proveedor)} · ${c.producto} · ${h.money(c.precio_unitario)}`)+'<label class="field">Origen<select name="origen"><option value="PLANEAMIENTO">Planeamiento</option><option value="MANTENIMIENTO">Mantenimiento</option></select></label>'+campo('cantidad','Cantidad','number')):'<p class="notice">Para comprar, el proveedor debe cargar su catálogo.</p>')
    +(eg.ordenes.length?form(h,'recepcion_compra','Registrar recepción',lista(h,'id_oc','Orden',eg.ordenes,o=>`${o.numero} · ${o.descripcion}`)+campo('cantidad','Cantidad recibida','number')+campo('recibido_por','Recibido por')):'');
}
