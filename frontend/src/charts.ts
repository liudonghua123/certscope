import { COLOR, VALIDATION_COLOR, providerColor } from './format';

const FONT = '"Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
const MONO = '"JetBrains Mono Variable", "JetBrains Mono", Consolas, monospace';
const SERIF = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", SimSun, serif';

const TOOLTIP = {
  confine: true,
  backgroundColor: COLOR.ink,
  borderWidth: 0,
  padding: [10, 12],
  textStyle: { color: COLOR.paper2, fontSize: 12, fontFamily: FONT },
  extraCssText: 'border-radius:6px;box-shadow:0 10px 28px rgba(24,33,28,.22);line-height:1.65;',
};

const tipTitle = (text: string) => `<div style="font-weight:700;font-size:13px;margin-bottom:3px">${text}</div>`;
const tipRow = (label: string, value: string) =>
  `<div style="display:flex;gap:14px;justify-content:space-between"><span style="opacity:.68">${label}</span><span style="font-family:${MONO};font-weight:600">${value}</span></div>`;

export function providerBarsOption(providers: any[]): any {
  const list = providers.slice(0, 12);
  const names = list.map((p) => p.provider);
  const byName: Record<string, any> = Object.fromEntries(list.map((p) => [p.provider, p]));
  return {
    animationDuration: 700,
    grid: { left: 4, right: 46, top: 6, bottom: 2, containLabel: true },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(30,60,50,.06)' } },
      formatter: (params: any) => {
        const p = params?.[0]?.data?.raw;
        if (!p) return '';
        return [
          tipTitle(p.provider),
          tipRow('服务高校', `${p.count} 所`),
          tipRow('有效样本占比', `${p.share}%`),
          tipRow('证书性质', p.cert_type === 'free' ? '免费 CA' : '商业 CA'),
          tipRow('OV / EV 证书', `${p.ov_ev} 张`),
          tipRow('通配符证书', `${p.wildcard_count} 张`),
          `<div style="margin-top:4px;opacity:.6;font-size:11px">点击查看使用该机构的高校 →</div>`,
        ].join('');
      },
    },
    xAxis: { type: 'value', show: false, max: Math.max(...list.map((p) => p.count)) * 1.16 },
    yAxis: {
      type: 'category',
      inverse: true,
      data: names,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: COLOR.ink,
        fontSize: 12.5,
        fontFamily: FONT,
        margin: 12,
        formatter: (v: string) => (v.length > 13 ? `${v.slice(0, 12)}…` : v),
      },
    },
    series: [
      {
        type: 'bar',
        barWidth: 15,
        cursor: 'pointer',
        data: list.map((p) => ({
          value: p.count,
          raw: p,
          itemStyle: { color: providerColor(p), borderRadius: [0, 2, 2, 0] },
        })),
        label: {
          show: true,
          position: 'right',
          distance: 8,
          color: COLOR.ink,
          fontFamily: MONO,
          fontWeight: 600,
          fontSize: 12,
          formatter: (p: any) => `${p.value}`,
        },
        emphasis: { itemStyle: { opacity: 0.82 } },
      },
    ],
  };
}

export function tierBarsOption(tiers: any[]): any {
  const list = tiers.filter((t) => t.total > 0);
  const labelMap: Record<string, string> = {
    '985': '985 高校',
    '211': '211 高校',
    '双一流': '双一流（非 211）',
    '其他本科': '其他本科',
    '港澳台': '港澳台高校',
  };
  const byKey: Record<string, any> = Object.fromEntries(list.map((t) => [t.key, t]));
  const maxOk = Math.max(...list.map((t) => t.ok), 1);
  return {
    animationDuration: 700,
    grid: { left: 4, right: 30, top: 6, bottom: 2, containLabel: true },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(30,60,50,.06)' } },
      formatter: (params: any) => {
        const key = params?.[0]?.name;
        const t = list.find((x) => labelMap[x.key] === key) || byKey[key];
        if (!t) return '';
        return [
          tipTitle(`${labelMap[t.key] || t.key}`),
          tipRow('有效样本', `${t.ok} 所`),
          tipRow('商业证书', `${t.commercial} 所 · ${t.commercial_rate}%`),
          tipRow('免费证书', `${t.free} 所 · ${t.free_rate}%`),
          tipRow('OV / EV 占比', `${t.ov_ev_rate}%`),
          tipRow('平均剩余有效期', t.avg_days_left === null ? '—' : `${t.avg_days_left} 天`),
          `<div style="margin-top:4px;opacity:.6;font-size:11px">点击筛选该层次高校 →</div>`,
        ].join('');
      },
    },
    xAxis: { type: 'value', show: false, max: maxOk * 1.1 },
    yAxis: {
      type: 'category',
      inverse: true,
      data: list.map((t) => labelMap[t.key] || t.key),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLOR.ink, fontSize: 12.5, fontFamily: FONT, margin: 12 },
    },
    series: [
      {
        // 透明“合计”条：只在整条末端标注该校层次的有效样本总数
        name: '总计',
        type: 'bar',
        barWidth: 22,
        barGap: '-100%',
        silent: true,
        z: 1,
        itemStyle: { color: 'transparent' },
        emphasis: { disabled: true },
        label: {
          show: true,
          position: 'right',
          distance: 8,
          color: COLOR.muted,
          fontFamily: MONO,
          fontSize: 11.5,
          formatter: (p: any) => `${list[p.dataIndex].ok}`,
        },
        data: list.map((t) => t.ok),
      },
      {
        name: '商业证书',
        type: 'bar',
        stack: 'total',
        barWidth: 22,
        cursor: 'pointer',
        itemStyle: { color: COLOR.verm },
        emphasis: { focus: 'series' },
        label: {
          show: true,
          position: 'insideLeft',
          distance: 7,
          color: '#FBF7EE',
          fontFamily: MONO,
          fontSize: 11.5,
          fontWeight: 600,
          formatter: (p: any) => (p.value >= 10 ? `${p.value}` : ''),
        },
        data: list.map((t) => ({ value: t.commercial, tierKey: t.key })),
      },
      {
        name: '免费证书',
        type: 'bar',
        stack: 'total',
        barWidth: 22,
        cursor: 'pointer',
        itemStyle: { color: COLOR.green },
        emphasis: { focus: 'series' },
        label: { show: false },
        data: list.map((t) => ({ value: t.free, tierKey: t.key })),
      },
    ],
  };
}

export function expiryBarsOption(expiry: any[]): any {
  const colorMap: Record<string, string> = {
    已过期: COLOR.vermDeep,
    '30天内': COLOR.verm,
    '31–90天': '#CF7B3E',
    '91–180天': '#C9A15A',
    '181–365天': '#4F7A68',
    '365天以上': COLOR.pine,
  };
  return {
    animationDuration: 700,
    grid: { left: 6, right: 10, top: 30, bottom: 4, containLabel: true },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(30,60,50,.06)' } },
      formatter: (params: any) => {
        const p = params?.[0];
        if (!p) return '';
        return [
          tipTitle(`${p.name}`),
          tipRow('高校数量', `${p.value} 所`),
          tipRow('占有效样本', `${p.data.share}%`),
          `<div style="margin-top:4px;opacity:.6;font-size:11px">点击查看对应高校 →</div>`,
        ].join('');
      },
    },
    xAxis: {
      type: 'category',
      data: expiry.map((e) => e.key),
      axisLine: { lineStyle: { color: COLOR.line } },
      axisTick: { show: false },
      axisLabel: { color: COLOR.inkSoft, fontSize: 12, fontFamily: FONT, margin: 12 },
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLOR.muted, fontSize: 11, fontFamily: MONO },
      splitLine: { lineStyle: { color: '#E4DDCC', type: 'dashed' } },
    },
    series: [
      {
        type: 'bar',
        barWidth: 34,
        cursor: 'pointer',
        data: expiry.map((e) => ({
          value: e.count,
          share: e.share,
          key: e.key,
          itemStyle: { color: colorMap[e.key] || COLOR.pine, borderRadius: [2, 2, 0, 0] },
        })),
        label: {
          show: true,
          position: 'top',
          distance: 7,
          color: COLOR.ink,
          fontFamily: MONO,
          fontWeight: 600,
          fontSize: 12.5,
        },
        emphasis: { itemStyle: { opacity: 0.82 } },
      },
    ],
  };
}

export function sanDistOption(sanDist: any[]): any {
  const colorMap: Record<string, string> = {
    '1': '#B9BFB6',
    '2–3': '#7C9B8F',
    '4–9': '#3F6C5D',
    '10–19': COLOR.pine,
    '20+': COLOR.verm,
  };
  return {
    animationDuration: 700,
    grid: { left: 6, right: 10, top: 30, bottom: 4, containLabel: true },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(30,60,50,.06)' } },
      formatter: (params: any) => {
        const p = params?.[0];
        if (!p) return '';
        return [tipTitle(`${p.name} 个 SAN`), tipRow('高校数量', `${p.value} 所`), tipRow('占有效样本', `${p.data.share}%`)].join('');
      },
    },
    xAxis: {
      type: 'category',
      data: sanDist.map((s) => s.key),
      axisLine: { lineStyle: { color: COLOR.line } },
      axisTick: { show: false },
      axisLabel: { color: COLOR.inkSoft, fontSize: 12, fontFamily: MONO, margin: 12 },
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLOR.muted, fontSize: 11, fontFamily: MONO },
      splitLine: { lineStyle: { color: '#E4DDCC', type: 'dashed' } },
    },
    series: [
      {
        type: 'bar',
        barWidth: 30,
        data: sanDist.map((s) => ({
          value: s.count,
          share: s.share,
          itemStyle: { color: colorMap[s.key] || COLOR.pine, borderRadius: [2, 2, 0, 0] },
        })),
        label: {
          show: true,
          position: 'top',
          distance: 7,
          color: COLOR.ink,
          fontFamily: MONO,
          fontWeight: 600,
          fontSize: 12.5,
        },
      },
    ],
  };
}

function donutBase(data: any[], centerTop: string, centerBottom: string): any {
  return {
    animationDuration: 700,
    tooltip: {
      ...TOOLTIP,
      trigger: 'item',
      formatter: (p: any) => [tipTitle(p.name), tipRow('高校数量', `${p.value} 所`), tipRow('占比', `${p.percent}%`)].join(''),
    },
    graphic: [
      {
        type: 'text',
        left: 'center',
        top: '36%',
        silent: true,
        style: { text: centerTop, fill: COLOR.ink, font: `900 34px ${SERIF}`, textAlign: 'center' },
      },
      {
        type: 'text',
        left: 'center',
        top: '53%',
        silent: true,
        style: { text: centerBottom, fill: COLOR.muted, font: `12px ${FONT}`, textAlign: 'center' },
      },
    ],
    series: [
      {
        type: 'pie',
        radius: ['63%', '84%'],
        center: ['50%', '47%'],
        avoidLabelOverlap: false,
        padAngle: 1.5,
        itemStyle: { borderRadius: 2, borderColor: COLOR.paper2, borderWidth: 2 },
        label: { show: false },
        labelLine: { show: false },
        emphasis: { scale: true, scaleSize: 4 },
        data,
      },
    ],
  };
}

export function validationDonutOption(validation: any[], kpi: any): any {
  const data = validation
    .filter((v) => v.count > 0 && v.key !== '自签名')
    .map((v) => ({ name: v.label || v.key, value: v.count, itemStyle: { color: VALIDATION_COLOR[v.key] || COLOR.muted } }));
  return donutBase(data, `${kpi.ov_ev_rate}%`, 'OV / EV 证书占比');
}

export function tlsDonutOption(kpi: any): any {
  const data = [
    { name: '支持 TLS 1.3', value: kpi.tls13, itemStyle: { color: COLOR.pine } },
    { name: '仅 TLS 1.2 及以下', value: Math.max(0, kpi.ok - kpi.tls13), itemStyle: { color: COLOR.amber } },
  ];
  return donutBase(data, `${kpi.tls13_rate}%`, '支持 TLS 1.3');
}

export function keyDonutOption(kpi: any): any {
  const data = [
    { name: 'RSA 公钥', value: kpi.ok - kpi.ecdsa, itemStyle: { color: COLOR.sky } },
    { name: 'ECC / EdDSA 公钥', value: kpi.ecdsa, itemStyle: { color: COLOR.verm } },
  ];
  return donutBase(data, `${(100 - kpi.ecdsa_rate).toFixed(1)}%`, 'RSA 公钥占比');
}

export function provinceBarsOption(provinces: any[]): any {
  const list = [...provinces].sort((a, b) => b.ok - a.ok || b.total - a.total).slice(0, 14);
  const maxOk = Math.max(...list.map((p) => p.ok), 1);
  return {
    animationDuration: 700,
    grid: { left: 4, right: 26, top: 4, bottom: 2, containLabel: true },
    tooltip: {
      ...TOOLTIP,
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(30,60,50,.06)' } },
      formatter: (params: any) => {
        const name = params?.[0]?.name;
        const p = list.find((x) => x.key === name);
        if (!p) return '';
        return [
          tipTitle(p.key),
          tipRow('有效样本', `${p.ok} 所${p.failed ? `（${p.failed} 所采集失败）` : ''}`),
          tipRow('商业证书', `${p.commercial} 所 · ${p.commercial_rate}%`),
          tipRow('免费证书', `${p.free} 所 · ${p.free_rate}%`),
          tipRow('30 天内到期', `${p.expiring30} 所`),
          tipRow('通配符使用率', `${p.wildcard_rate}%`),
          `<div style="margin-top:4px;opacity:.6;font-size:11px">点击筛选该地区高校 →</div>`,
        ].join('');
      },
    },
    xAxis: { type: 'value', show: false, max: maxOk * 1.08 },
    yAxis: {
      type: 'category',
      inverse: true,
      data: list.map((p) => p.key),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLOR.ink, fontSize: 12, fontFamily: FONT, margin: 10, width: 78, overflow: 'truncate' },
    },
    series: [
      {
        name: '商业证书',
        type: 'bar',
        stack: 'total',
        barWidth: 14,
        cursor: 'pointer',
        itemStyle: { color: COLOR.verm },
        data: list.map((p) => ({ value: p.commercial, province: p.key })),
      },
      {
        name: '免费证书',
        type: 'bar',
        stack: 'total',
        barWidth: 14,
        cursor: 'pointer',
        itemStyle: { color: COLOR.green, borderRadius: [0, 2, 2, 0] },
        data: list.map((p) => ({ value: p.free, province: p.key })),
      },
    ],
  };
}
