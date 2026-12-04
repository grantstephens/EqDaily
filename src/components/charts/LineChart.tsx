import React, { useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import type { TrendOverlay } from '../../domain/trend';
import { CHART_PAD, linePath, scalePoints, scaleY, segments, shortDate, type DatedPoint } from './chartGeometry';

interface Props {
  points: DatedPoint[];
  dates: string[];
  axisMin: number;
  axisMax: number;
  height?: number;
  yLabel?: (v: number) => string;
  /** Long-term baseline (dotted) and short-term trend (solid) drawn over the raw answers. */
  overlay?: TrendOverlay | null;
  /** false hides the raw answers: for 0/1 data a rolling rate says more than a row of dots at the top and bottom. */
  showAnswers?: boolean;
}

const defaultLabel = (v: number) => String(Number(v.toFixed(1)));

/**
 * A line chart over a window of days. Skipped days leave gaps, not slopes. With an overlay the raw
 * answers step back (faint dots and hairline) so the 2-week trend can lead, and a dotted line marks
 * the long-term average. The trend is an estimate, so it runs unbroken across skipped days.
 */
export function LineChart({ points, dates, axisMin, axisMax, height = 120, yLabel = defaultLabel, overlay = null, showAnswers = true }: Props) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const color = theme.colors.primary;
  const scaled = (pts: DatedPoint[]) => scalePoints(pts, dates, width, height, axisMin, axisMax);
  const baselineY = overlay ? scaleY(overlay.baseline, height, axisMin, axisMax) : 0;

  return (
    <View accessibilityLabel={`Chart of ${points.length} answers${overlay ? ', with a 2-week trend and the long-term average' : ''}`}>
      <View style={{ flexDirection: 'row' }}>
        <View style={{ width: 40, height, justifyContent: 'space-between' }}>
          <Text variant="labelSmall">{yLabel(axisMax)}</Text>
          <Text variant="labelSmall">{yLabel(axisMin)}</Text>
        </View>
        <View testID="chart-canvas" style={{ flex: 1, height }} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
          {width > 0 && (
            <Svg width={width} height={height}>
              {overlay && (
                <Line testID="chart-baseline" x1={CHART_PAD} x2={width - CHART_PAD} y1={baselineY} y2={baselineY}
                  stroke={theme.colors.onSurfaceVariant} strokeWidth={1.5} strokeDasharray="2 5" strokeLinecap="round" />
              )}
              {showAnswers && segments(points, dates).map((run, i) =>
                run.length > 1 ? (
                  <Path key={i} d={linePath(scaled(run))} stroke={color} strokeWidth={overlay ? 1 : 2} strokeOpacity={overlay ? 0.35 : 1} fill="none" />
                ) : null)}
              {overlay && overlay.trend.length > 1 && (
                <Path testID="chart-trend" d={linePath(scaled(overlay.trend))} stroke={color} strokeWidth={3}
                  strokeLinecap="round" strokeLinejoin="round" fill="none" />
              )}
              {/* the newest point is picked out in the accent, like the dot on the logo's graph tail */}
              {showAnswers
                ? scaled(points).map((p, i, all) => (
                  <Circle key={i} cx={p.x} cy={p.y} r={i === all.length - 1 ? 5 : overlay ? 2.5 : 3.5}
                    fill={i === all.length - 1 ? theme.colors.tertiary : color} fillOpacity={overlay && i !== all.length - 1 ? 0.4 : 1} />
                ))
                : overlay && scaled(overlay.trend).slice(-1).map((p) => (
                  <Circle key="now" cx={p.x} cy={p.y} r={5} fill={theme.colors.tertiary} />
                ))}
            </Svg>
          )}
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 40 }}>
        <Text variant="labelSmall">{dates.length > 0 ? shortDate(dates[0]!) : ''}</Text>
        <Text variant="labelSmall">{dates.length > 1 ? shortDate(dates[dates.length - 1]!) : ''}</Text>
      </View>
      {overlay && (
        <View testID="chart-legend" style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 40, paddingTop: 4 }}>
          <Text variant="labelSmall" style={{ color }}>{`━ 2-week trend ${yLabel(overlay.current)}`}</Text>
          <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{`┈ long-term average ${yLabel(overlay.baseline)}`}</Text>
        </View>
      )}
    </View>
  );
}
