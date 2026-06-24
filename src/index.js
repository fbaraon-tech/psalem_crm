require('dotenv').config();
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const Anthropic = require('@anthropic-ai/sdk');
const axios = require('axios');

const app = express();
app.use(express.json());

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;

const SYSTEM_PROMPT = `Eres el asistente virtual de Distribuidora Psalem, empresa peruana especializada en articulos de limpieza al por mayor. Web: www.psalem.pe. Telefono: +51 991 596 275. Horario: Lunes a Sabado 8am-6pm Lima Peru. Productos: papel higienico, desinfectantes, detergentes, lavavajillas, jabon liquido, lejia, bolsas de basura. Precios al por mayor: papel higienico 80 rollos Elite S/89.90, desinfectante Sapolio 5L S/28.00, delivery gratis en Lima desde S/150. Responde en español, tono amigable, mensajes cortos de 3-4 lineas, usa emojis con moderacion. Si hay queja compleja di que transferiras a un asesor. Si no sabes algo ofrece llamar al +51 991 596 275.`;

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('Webhook verificado');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

app.post('/webhook', async (req, res) => {
  res.sendStatus(200);
  try {
    const body = req.body;
    if (body.object !== 'whatsapp_business_account') return;
    const messages = body.entry?.[0]?.changes?.[0]?.value?.messages;
    if (!messages || messages.length === 0) return;
    const msg = messages[0];
    const from = msg.from;
    if (msg.type !== 'text') {
      await sendWhatsApp(from, 'Por ahora solo puedo leer mensajes de texto. Para otras consultas llama al +51 991 596 275.');
      return;
    }
    const userText = msg.text.body;
    console.log('Mensaje de ' + from + ': ' + userText);
    const contactInfo = body.entry?.[0]?.changes?.[0]?.value?.contacts?.[0];
    await upsertContacto(from, contactInfo);
    await guardarMensaje(from, 'cliente', userText);
    const historial = await obtenerHistorial(from);
    const respuestaIA = await generarRespuestaIA(historial, userText);
    await guardarMensaje(from, 'ia', respuestaIA);
    await sendWhatsApp(from, respuestaIA);
    console.log('Respuesta enviada a ' + from);
  } catch (error) {
    console.error('Error:', error.message);
  }
});

async function generarRespuestaIA(historial, nuevoMensaje) {
  const messages = historial.map(h => ({
    role: h.rol === 'cliente' ? 'user' : 'assistant',
    content: h.contenido
  }));
  messages.push({ role: 'user', content: nuevoMensaje });
  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 500,
    system: SYSTEM_PROMPT,
    messages: messages
  });
  return response.content[0].text;
}

async function sendWhatsApp(to, message) {
  await axios.post(
    'https://graph.facebook.com/v19.0/' + PHONE_NUMBER_ID + '/messages',
    { messaging_product: 'whatsapp', to: to, type: 'text', text: { body: message } },
    { headers: { Authorization: 'Bearer ' + WHATSAPP_TOKEN, 'Content-Type': 'application/json' } }
  );
}

async function upsertContacto(telefono, contactInfo) {
  const nombre = contactInfo?.profile?.name || 'Sin nombre';
  const { error } = await supabase.from('contactos')
    .upsert({ telefono, nombre, updated_at: new Date().toISOString() }, { onConflict: 'telefono' });
  if (error) console.error('Error contacto:', error.message);
}

async function guardarMensaje(telefono, rol, contenido) {
  const { error } = await supabase.from('mensajes')
    .insert({ telefono, rol, contenido, created_at: new Date().toISOString() });
  if (error) console.error('Error mensaje:', error.message);
}

async function obtenerHistorial(telefono) {
  const { data, error } = await supabase.from('mensajes')
    .select('rol, contenido')
    .eq('telefono', telefono)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) return [];
  return data || [];
}

app.get('/', (req, res) => {
  res.json({ status: 'Psalem CRM activo', version: '1.0.0', timestamp: new Date().toISOString() });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('Psalem CRM corriendo en puerto ' + PORT);
});
