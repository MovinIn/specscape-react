import Highcharts from 'highcharts'
import { SERIES_COLORS } from './chartColors'

export { SERIES_COLORS }

const ink = '#243647'
const muted = '#697a8a'
const line = '#e6ecf1'
const font = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"

let applied = false

/** Workspace look for every Highcharts chart: thin marks, recessive axes, ink text. */
export function applyChartTheme() {
  if (applied) return
  applied = true
  Highcharts.setOptions({
    colors: SERIES_COLORS,
    chart: { backgroundColor: 'transparent', style: { fontFamily: font }, spacing: [16, 12, 12, 8] },
    title: { align: 'left', x: 4, style: { color: ink, fontSize: '14px', fontWeight: '600' } },
    subtitle: { align: 'left', x: 4, style: { color: muted, fontSize: '12px' } },
    credits: { position: { align: 'left', x: 12 }, style: { color: '#a5b1bc', fontSize: '9px' } },
    legend: {
      itemStyle: { color: ink, fontWeight: '500', fontSize: '12px' },
      itemHoverStyle: { color: '#2675b9' },
      symbolRadius: 3,
    },
    xAxis: {
      lineColor: line, tickColor: line, gridLineColor: line,
      labels: { style: { color: muted, fontSize: '11px' } },
      title: { style: { color: muted, fontSize: '11px', fontWeight: '500' } },
    },
    yAxis: {
      lineColor: line, tickColor: line, gridLineColor: line,
      labels: { style: { color: muted, fontSize: '11px' } },
      title: { style: { color: muted, fontSize: '11px', fontWeight: '500' } },
    },
    tooltip: {
      backgroundColor: '#ffffff', borderColor: '#dfe6ec', borderRadius: 6, shadow: false,
      style: { color: ink, fontSize: '12px' },
    },
    plotOptions: {
      series: { animation: { duration: 300 } },
      column: { borderWidth: 0, borderRadius: 3, groupPadding: 0.12, pointPadding: 0.06 },
      bar: { borderWidth: 0, borderRadius: 3, groupPadding: 0.12, pointPadding: 0.06 },
      pie: { innerSize: '58%', borderWidth: 2, borderColor: '#ffffff', dataLabels: { style: { color: ink, fontWeight: '500', textOutline: 'none' } } },
      line: { lineWidth: 2 },
      spline: { lineWidth: 2 },
    },
  })
}
