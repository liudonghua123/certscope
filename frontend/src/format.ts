export const COLOR = {
  paper: '#F4F0E6',
  paper2: '#FBF9F3',
  paper3: '#EDE8DA',
  ink: '#18211C',
  inkSoft: '#43504A',
  muted: '#7C8178',
  line: '#D9D2C2',
  lineStrong: '#BDB4A0',
  pine: '#1E3C32',
  pineMid: '#2F5B4C',
  pineSoft: '#5C8676',
  pinePale: '#DCE6DF',
  verm: '#B9472F',
  vermDeep: '#7C2D1C',
  vermSoft: '#D47A62',
  vermPale: '#F3DFD8',
  amber: '#BB873C',
  amberDeep: '#8B6226',
  amberPale: '#F2E6D0',
  sky: '#42647A',
  skyPale: '#DDE6EC',
  green: '#2F6B55',
  greenPale: '#DDE9E2',
  sand: '#D8C39B',
  charcoal: '#5B635D',
} as const;

export const CERT_TYPE_LABEL: Record<string, string> = {
  commercial: '商业证书',
  free: '免费证书',
  other: '其他 / 未识别',
  self_signed: '自签名',
};

export const CERT_TYPE_COLOR: Record<string, string> = {
  commercial: COLOR.verm,
  free: COLOR.green,
  other: COLOR.amber,
  self_signed: COLOR.charcoal,
};

export const VALIDATION_COLOR: Record<string, string> = {
  EV: COLOR.vermDeep,
  OV: COLOR.verm,
  DV: COLOR.sky,
  自签名: COLOR.charcoal,
};

export const TIER_ORDER = ['985', '211', '双一流', '其他本科', '港澳台'];

export const FLAG_LABEL: Record<string, string> = {
  wildcard: '通配符证书',
  shared_san: 'SAN 跨主域',
  expiring30: '30 天内到期',
  expired: '已过期',
  untrusted: '未通过信任校验',
  hostname_mismatch: '主机名不匹配',
  ov_ev: 'OV / EV 证书',
  ev: 'EV 证书',
  weak: '弱密钥 / SHA-1',
  no_tls13: '不支持 TLS 1.3',
  multi_san: 'SAN ≥ 4',
};

export const TRUST_LABEL: Record<string, string> = {
  trusted: '信任校验通过',
  incomplete_chain: '证书链不完整',
  handshake_failed: '校验握手失败（协议或套件过旧）',
  expired: '证书已过期',
  mismatch: '主机名不匹配',
  untrusted: '未通过信任校验',
};

export const POPULAR_PROVIDER_GROUPS: Record<string, string> = {
  DigiCert: 'DigiCert 系',
  GeoTrust: 'DigiCert 系',
  RapidSSL: 'DigiCert 系',
  Thawte: 'DigiCert 系',
};

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

export function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${fmtDate(iso)} ${hh}:${mm}`;
}

export function fmtMonthDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export function daysTone(days: number | null | undefined): 'expired' | 'urgent' | 'soon' | 'fine' | 'none' {
  if (days === null || days === undefined) return 'none';
  if (days < 0) return 'expired';
  if (days <= 30) return 'urgent';
  if (days <= 90) return 'soon';
  return 'fine';
}

export function daysText(days: number | null | undefined): string {
  if (days === null || days === undefined) return '—';
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  if (days === 0) return '今天到期';
  return `剩 ${days} 天`;
}

export function durationText(ms: number | null | undefined): string {
  if (!ms) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} 秒`;
  return `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`;
}

export function providerColor(p: { is_free?: boolean; is_chinese?: boolean }): string {
  if (p.is_free) return COLOR.green;
  if (p.is_chinese) return COLOR.verm;
  return COLOR.pine;
}

export function truncate(s: string, n = 12): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
