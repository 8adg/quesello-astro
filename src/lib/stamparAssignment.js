import { stamparSupabase } from './stamparSupabase.js';

export function isQrStampText(text) {
  if (!text || typeof text !== 'string') return false;
  return /sello\s*qr|qr\s*3\s*[x×]\s*3|stamp\.ar/i.test(text);
}

export async function listStamparStamps() {
  const { data, error } = await stamparSupabase
    .from('stamps')
    .select('*')
    .order('token', { ascending: true });

  if (error) {
    throw new Error(error.message);
  }
  return data || [];
}

export async function assignNextVirginTokenToOrder({
  orderRef,
  customerName = '',
}) {
  const cleanRef = String(orderRef || '').trim();
  if (!cleanRef) {
    throw new Error('Falta el número o referencia de presupuesto.');
  }

  // Verificar si este presupuesto ya tiene un token asignado
  const { data: existingAssigned, error: existingError } = await stamparSupabase
    .from('stamps')
    .select('*')
    .eq('order_ref', cleanRef)
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new Error(
      `No se pudo verificar asignación existente (¿existen las columnas order_ref y customer_name en stamps?): ${existingError.message}`
    );
  }
  if (existingAssigned) {
    return { stamp: existingAssigned, alreadyAssigned: true };
  }

  // Buscar el siguiente token VIRGEN libre (sin order_ref)
  const { data: nextVirgin, error: virginError } = await stamparSupabase
    .from('stamps')
    .select('*')
    .eq('status', 'unclaimed')
    .is('order_ref', null)
    .order('token', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (virginError) {
    throw new Error(`Error al buscar token virgen libre: ${virginError.message}`);
  }
  if (!nextVirgin) {
    throw new Error(
      'No hay tokens vírgenes libres disponibles. Generá un nuevo lote en Sellos QR.'
    );
  }

  const { data: updated, error: updateError } = await stamparSupabase
    .from('stamps')
    .update({
      order_ref: cleanRef,
      customer_name: String(customerName || '').trim() || null,
    })
    .eq('token', nextVirgin.token)
    .is('order_ref', null)
    .select()
    .single();

  if (updateError) {
    throw new Error(`Error al asignar token #${nextVirgin.token}: ${updateError.message}`);
  }

  return { stamp: updated, alreadyAssigned: false };
}

export async function releaseStampOrderAssignment(token) {
  const cleanToken = String(token || '').trim().toUpperCase();
  if (!cleanToken) return null;

  const { data, error } = await stamparSupabase
    .from('stamps')
    .update({
      order_ref: null,
      customer_name: null,
    })
    .eq('token', cleanToken)
    .eq('status', 'unclaimed')
    .select()
    .single();

  if (error) {
    throw new Error(`Error al liberar token #${cleanToken}: ${error.message}`);
  }
  return data;
}
