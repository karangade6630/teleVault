import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  Pressable,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Image } from 'expo-image';

interface ZoomableImageProps {
  uri: string;
  placeholderUri?: string | null;
  width: number;
  height: number;
  /** Single tap (used to show/hide the viewer toolbars). */
  onTap: () => void;
  /** True while the image is zoomed in, so the parent slider can stop swiping. */
  onZoomChange: (zoomed: boolean) => void;
}

const DOUBLE_TAP_MS = 260;
const ZOOM_FACTOR = 2.5;

/**
 * iOS: native pinch-to-zoom (ScrollView zoom) + double-tap.
 * Android: double-tap to zoom, then drag to pan (RN's ScrollView has no native pinch on Android).
 */
export function ZoomableImage({
  uri,
  placeholderUri,
  width,
  height,
  onTap,
  onZoomChange,
}: ZoomableImageProps) {
  const iosScroll = useRef<any>(null) // eslint-disable-line @typescript-eslint/no-explicit-any -- scrollResponderZoomTo is iOS-only and missing from RN's public types;
  const lastTapAt = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomedRef = useRef(false);
  const [androidZoomed, setAndroidZoomed] = useState(false);

  const setZoomed = useCallback(
    (next: boolean) => {
      if (zoomedRef.current === next) return;
      zoomedRef.current = next;
      onZoomChange(next);
    },
    [onZoomChange]
  );

  useEffect(
    () => () => {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      onZoomChange(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const toggleZoom = useCallback(() => {
    if (Platform.OS === 'ios') {
      if (zoomedRef.current) {
        iosScroll.current?.scrollResponderZoomTo({ x: 0, y: 0, width, height, animated: true });
      } else {
        const w = width / ZOOM_FACTOR;
        const h = height / ZOOM_FACTOR;
        iosScroll.current?.scrollResponderZoomTo({
          x: (width - w) / 2,
          y: (height - h) / 2,
          width: w,
          height: h,
          animated: true,
        });
      }
    } else {
      const next = !zoomedRef.current;
      setAndroidZoomed(next);
      setZoomed(next);
    }
  }, [width, height, setZoomed]);

  const handleTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTapAt.current < DOUBLE_TAP_MS) {
      lastTapAt.current = 0;
      if (tapTimer.current) clearTimeout(tapTimer.current);
      toggleZoom();
      return;
    }
    lastTapAt.current = now;
    tapTimer.current = setTimeout(() => {
      lastTapAt.current = 0;
      onTap();
    }, DOUBLE_TAP_MS);
  }, [onTap, toggleZoom]);

  const image = (w: number, h: number) => (
    <Image
      source={{ uri }}
      placeholder={placeholderUri ? { uri: placeholderUri } : undefined}
      contentFit="contain"
      cachePolicy="memory-disk"
      transition={150}
      style={{ width: w, height: h }}
    />
  );

  if (Platform.OS === 'ios') {
    const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const scale = e.nativeEvent.zoomScale ?? 1;
      setZoomed(scale > 1.02);
    };
    return (
      <ScrollView
        ref={iosScroll}
        style={{ width, height }}
        contentContainerStyle={{ width, height }}
        maximumZoomScale={4}
        minimumZoomScale={1}
        bouncesZoom
        centerContent
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={onScroll}
      >
        <Pressable onPress={handleTap} style={{ width, height }}>
          {image(width, height)}
        </Pressable>
      </ScrollView>
    );
  }

  if (!androidZoomed) {
    return (
      <Pressable onPress={handleTap} style={{ width, height }}>
        {image(width, height)}
      </Pressable>
    );
  }

  const zw = width * ZOOM_FACTOR;
  const zh = height * ZOOM_FACTOR;
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      style={{ width, height }}
      contentOffset={{ x: (zw - width) / 2, y: 0 }}
      showsHorizontalScrollIndicator={false}
    >
      <ScrollView
        nestedScrollEnabled
        style={{ width: zw, height }}
        contentOffset={{ x: 0, y: (zh - height) / 2 }}
        showsVerticalScrollIndicator={false}
      >
        <Pressable onPress={handleTap} style={{ width: zw, height: zh }}>
          {image(zw, zh)}
        </Pressable>
      </ScrollView>
    </ScrollView>
  );
}
