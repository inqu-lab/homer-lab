import { useEffect, useRef } from 'react'
import { init, use, graphic } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { clock, stamp, display, Empty } from './shared.js'
import { DAY, type Sample } from '../../packages/domain/index.js'
use([LineChart, GridComponent, TooltipComponent, CanvasRenderer])
export function Chart({
  samples,
  unit,
  height = 220,
  color = '#469cff',
  gap,
}: {
  samples: Sample[]
  unit: string
  height?: number
  color?: string
  gap?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const empty = !samples.some((s) => typeof s.value === 'number')
  useEffect(() => {
    if (!ref.current || empty) return
    const chart = init(ref.current)
    const long = samples.at(-1)!.at - samples[0].at > DAY * 2
    const data: (number | null)[][] = []
    samples.forEach(({ at, value }, i) => {
      if (i && gap && at - samples[i - 1].at > gap) data.push([samples[i - 1].at + gap, null])
      data.push([at, typeof value === 'number' ? value : null])
    })
    const draw = () => {
      const style = getComputedStyle(document.documentElement)
      const muted = style.getPropertyValue('--muted'),
        grid = style.getPropertyValue('--line')
      const narrow = chart.getWidth() < 480
      chart.setOption({
        useUTC: true,
        animation: false,
        textStyle: { fontFamily: 'Inter Variable, sans-serif', color: muted },
        grid: { top: 10, left: narrow ? 45 : 61, right: 18, bottom: 29, outerBoundsMode: 'none' },
        tooltip: {
          trigger: 'axis',
          renderMode: 'richText',
          confine: true,
          backgroundColor: '#192637',
          borderColor: '#354763',
          textStyle: { color: '#efefef', fontSize: 12 },
          axisPointer: { type: 'line', lineStyle: { color, type: 'dashed' } },
          formatter: (points: any[]) => {
            const [at, value] = points[0].data
            return stamp(at) + '\n' + display(value, unit)
          },
        },
        xAxis: {
          type: 'time',
          boundaryGap: false,
          splitNumber: narrow ? 4 : 7,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: muted,
            fontSize: 11,
            margin: 13,
            hideOverlap: true,
            formatter: (v: number) => (long ? stamp(v).slice(5, 10) : clock(v, false)),
          },
        },
        yAxis: {
          type: 'value',
          scale: unit !== 'W',
          splitNumber: 4,
          axisLabel: {
            margin: 10,
            color: muted,
            fontSize: 11,
            formatter: (v: number) => v.toLocaleString('sv-SE'),
          },
          splitLine: { lineStyle: { color: grid, type: 'dashed' } },
        },
        series: [
          {
            type: 'line',
            data,
            showSymbol: false,
            smooth: 0.19,
            sampling: 'lttb',
            lineStyle: { color, width: 2.2 },
            itemStyle: { color },
            areaStyle: {
              color: new graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color },
                { offset: 1, color: 'transparent' },
              ]),
              opacity: 0.36,
            },
          },
        ],
      })
    }
    draw()
    const observer = new ResizeObserver(() => {
      chart.resize()
      draw()
    })
    observer.observe(ref.current)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      observer.disconnect()
      theme.disconnect()
      chart.dispose()
    }
  }, [samples, unit, color, empty, gap])
  return empty ? (
    <Empty />
  ) : (
    <div
      ref={ref}
      style={{ width: '100%', height }}
      role="img"
      aria-label={unit + ' · ' + stamp(samples[0].at) + ' – ' + stamp(samples.at(-1)?.at)}
    />
  )
}
