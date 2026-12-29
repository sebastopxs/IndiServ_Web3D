// Traducción de categorías, estados y subcategorías de diagnóstico (es / en / pt)
const DIAG_CATEGORIES = {
  "Fuente de Poder": { en: "Power Supply", pt: "Fonte de Alimentação" },
  "Placa Base": { en: "Motherboard", pt: "Placa-mãe" },
  "Memoria RAM": { en: "RAM Memory", pt: "Memória RAM" },
  "RAM": { en: "RAM", pt: "RAM" },
  "Tarjeta Gráfica": { en: "Graphics Card", pt: "Placa de Vídeo" },
  "Video": { en: "Video", pt: "Vídeo" },
  "Enfriamiento": { en: "Cooling", pt: "Refrigeração" },
  "Hardware": { en: "Hardware", pt: "Hardware" },
  "Software": { en: "Software", pt: "Software" },
  "Almacenamiento": { en: "Storage", pt: "Armazenamento" },
  "Rendimiento": { en: "Performance", pt: "Desempenho" },
  "Red": { en: "Network", pt: "Rede" },
  "Red / Internet": { en: "Network / Internet", pt: "Rede / Internet" },
  "Sistema": { en: "System", pt: "Sistema" },
  "Batería": { en: "Battery", pt: "Bateria" },
  "Batería Laptop": { en: "Laptop Battery", pt: "Bateria do Notebook" },
};

const DIAG_SUBCATEGORIES = {
  "Cable desconectado": { en: "Disconnected cable", pt: "Cabo desconectado" },
  "Interruptor apagado": { en: "Switch turned off", pt: "Interruptor desligado" },
  "Falla total de PSU": { en: "Total PSU failure", pt: "Falha total da fonte" },
  "Ventilador trabado": { en: "Jammed fan", pt: "Ventoinha travada" },
  "Voltaje inestable": { en: "Unstable voltage", pt: "Tensão instável" },
  "Falla de POST": { en: "POST failure", pt: "Falha de POST" },
  "No detectada": { en: "Not detected", pt: "Não detectada" },
  "No inicializada": { en: "Not initialized", pt: "Não inicializada" },
  "Cortocircuito": { en: "Short circuit", pt: "Curto-circuito" },
  "Sin señal": { en: "No signal", pt: "Sem sinal" },
  "Ventilador inactivo": { en: "Inactive fan", pt: "Ventoinha inativa" },
  "Mantenimiento térmico": { en: "Thermal maintenance", pt: "Manutenção térmica" },
  "Falla de sensor": { en: "Sensor failure", pt: "Falha de sensor" },
  "Falla Pre-POST": { en: "Pre-POST failure", pt: "Falha Pré-POST" },
  "Bootloader corrupto": { en: "Corrupted bootloader", pt: "Bootloader corrompido" },
  "Conflicto de SO": { en: "OS conflict", pt: "Conflito de SO" },
  "Thermal Throttling": { en: "Thermal Throttling", pt: "Thermal Throttling" },
  "Chequeo Preventivo": { en: "Preventive check", pt: "Verificação preventiva" },
  "Proceso parásito": { en: "Parasitic process", pt: "Processo parasita" },
  "Saturación I/O": { en: "I/O saturation", pt: "Saturação de E/S" },
  "Saturación de Inicio": { en: "Startup saturation", pt: "Saturação na inicialização" },
  "Configuración Base": { en: "Base configuration", pt: "Configuração base" },
  "Inestabilidad XMP/EXPO": { en: "XMP/EXPO instability", pt: "Instabilidade XMP/EXPO" },
};

const DIAG_STATUS = {
  "Certificación Óptima": { en: "Optimal Certification", pt: "Certificação Ótima" },
  "Requiere Atención": { en: "Needs Attention", pt: "Requer Atenção" },
  "OK": { en: "OK", pt: "OK" },
  "Revisar": { en: "Check", pt: "Verificar" },
  "EN ESPERA": { en: "IDLE", pt: "AGUARDANDO" },
  "ESTABLE": { en: "STABLE", pt: "ESTÁVEL" },
  "CANCELADO": { en: "CANCELLED", pt: "CANCELADO" },
  "THROTTLING": { en: "THROTTLING", pt: "THROTTLING" },
};

export function translateDiagTerm(term, locale = "es") {
  if (!term) return "";
  const lang = locale === "en" || locale === "pt" ? locale : "es";
  if (lang === "es") return String(term);
  const key = String(term).trim();
  const entry = DIAG_CATEGORIES[key] || DIAG_SUBCATEGORIES[key] || DIAG_STATUS[key];
  return entry?.[lang] || key;
}
