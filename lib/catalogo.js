// El precio sale del catálogo del proveedor: no se digita en la orden ni en la factura.
import {emitirOrdenCompra,registrarFacturaProveedor} from './finanzas-fase3.js';
const falla=(m,status=400)=>{throw Object.assign(new Error(m),{status});};

export async function registrarProductoProveedor(repo,a){
  if(!a.producto||!(a.precio_unitario>0))falla('Indica el producto y un precio mayor que cero.');
  return repo.insertar('catalogo_proveedor',{id_proveedor:a.id_proveedor,producto:a.producto,precio_unitario:a.precio_unitario});
}
export async function ordenDesdeCatalogo(repo,a){
  const [item]=await repo.listar('catalogo_proveedor',{id:a.id_item});
  if(!item)falla('Producto no encontrado en el catálogo.',404);
  return emitirOrdenCompra(repo,{...a,id_proveedor:item.id_proveedor,descripcion:item.producto,precio_unitario:Number(item.precio_unitario)});
}
export async function facturaDesdeOrden(repo,a){
  const [oc]=await repo.listar('ordenes_compra',{id:a.id_oc});
  return registrarFacturaProveedor(repo,{...a,precio_unitario:a.precio_unitario||Number(oc?.precio_unitario)});
}
