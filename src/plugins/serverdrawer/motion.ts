import { findByProps, findByStoreName } from "@metro";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform, Pressable } from "react-native";

import type * as t from "./types";

export function createDrawerMotion(Gesture: t.NativeGestureModule["Gesture"]) {
    const panels: t.DiscordPanelsConfig = findByProps("DEFAULT_PANELS_ANIMATION_CONFIG", "ANDROID_PANELS_ANIMATION_CONFIG");
    const accessibility: t.DrawerAccessibilityStore = findByStoreName("AccessibilityStore");
    const config = Platform.OS === "android" ? panels.ANDROID_PANELS_ANIMATION_CONFIG : panels.DEFAULT_PANELS_ANIMATION_CONFIG;

    if (!config || typeof panels.isTimingConfig !== "function" || typeof Gesture?.Pan !== "function" || typeof Gesture?.Race !== "function"
        || typeof accessibility?.useReducedMotion !== "boolean") {
        throw new Error("ServerDrawer: native panel animations are unavailable");
    }

    const animate = (value: Animated.Value, next: number, open: boolean, velocity = 0, fling = false, complete?: Animated.EndCallback) => {
        const openAnimation = fling ? config.swipeSidePanelOpen : config.nonSwipeSidePanelOpen;
        const closeAnimation = fling ? config.swipeSidePanelClose : config.nonSwipeSidePanelClose;
        const animation = open ? openAnimation : closeAnimation;

        if (accessibility.useReducedMotion) {
            value.stopAnimation();
            value.setValue(next);
            complete?.({ finished: true });
            return;
        }

        if (panels.isTimingConfig(animation)) {
            const easing = typeof animation.easing === "object" ? animation.easing.factory() : animation.easing;
            Animated.timing(value, { ...animation, easing, toValue: next, useNativeDriver: true }).start(complete);
        } else {
            Animated.spring(value, { ...animation, velocity, toValue: next, useNativeDriver: true }).start(complete);
        }
    };

    function useDrawerMotion(expanded: boolean, minimum: number, maximum: number, listAtTop: boolean,
        dragging: boolean, onOpen: (open: boolean) => void, onView?: (view: t.DrawerView) => void) {
        const distance = maximum - minimum;
        const [translate] = useState(() => new Animated.Value(expanded ? 0 : distance));
        const [contentMounted, setContentMounted] = useState(expanded);
        const position = useRef(expanded ? 0 : distance);
        const target = useRef(position.current);
        const origin = useRef(0);
        const callbacks = useRef({ onOpen, onView });
        callbacks.current = { onOpen, onView };
        const canSwitch = expanded && !dragging && !!onView;

        const settle = (open: boolean, velocity = 0, fling = false) => {
            target.current = open ? 0 : distance;
            if (open) setContentMounted(true);
            animate(translate, target.current, open, velocity, fling, ({ finished }) => {
                if (finished && target.current === distance) setContentMounted(false);
            });
        };

        useEffect(() => {
            const listener = translate.addListener(({ value }) => { position.current = value; });

            return () => { translate.stopAnimation(); translate.removeListener(listener); };
        }, [translate]);

        useEffect(() => {
            if (target.current !== (expanded ? 0 : distance)) settle(expanded);
        }, [expanded, distance]);

        const gestures = useMemo(() => {
            const configure = () => Gesture.Pan().runOnJS(true).shouldCancelWhenOutside(false)
                .enabled(!dragging && (!expanded || listAtTop))
                .activeOffsetY(expanded ? config.touchSlopForPanGesture : -config.touchSlopForPanGesture)
                .failOffsetY(expanded ? -config.touchSlopForPanGesture : config.touchSlopForPanGesture)
                .failOffsetX([-config.touchSlopForPanGesture, config.touchSlopForPanGesture])
                .onStart(event => {
                    translate.stopAnimation();
                    setContentMounted(true);
                    origin.current = position.current - event.translationY;
                })
                .onUpdate(event => {
                    position.current = Math.max(0, Math.min(distance, origin.current + event.translationY));
                    translate.setValue(position.current);
                })
                .onEnd(event => {
                    const fling = Math.abs(event.velocityY) > config.minFlingVelocityX;
                    const open = fling ? event.velocityY < 0 : position.current < distance / 2;
                    settle(open, event.velocityY, fling);
                    callbacks.current.onOpen(open);
                })
                .onFinalize((_event, success) => {
                    if (!success) settle(target.current === 0);
                });

            const horizontal = Gesture.Pan().runOnJS(true).enabled(canSwitch)
                .activeOffsetX([-config.touchSlopForPanGesture, config.touchSlopForPanGesture])
                .failOffsetY([-config.touchSlopForPanGesture, config.touchSlopForPanGesture])
                .onEnd((event, success) => {
                    const fling = Math.abs(event.velocityX) > config.minFlingVelocityX;
                    if (success && (fling || Math.abs(event.translationX) >= config.touchSlopForPanGesture * 3)) {
                        callbacks.current.onView?.((fling ? event.velocityX : event.translationX) > 0 ? "servers" : "dms");
                    }
                });

            return { gesture: Gesture.Race(configure(), horizontal), overlayGesture: configure() };
        }, [expanded, distance, listAtTop, dragging, canSwitch]);

        return { ...gestures, contentMounted: expanded || contentMounted, panelStyle: { transform: [{ translateY: translate }] },
            compactStyle: { opacity: translate.interpolate({ inputRange: [0, distance], outputRange: [0, 1], extrapolate: "clamp" }) },
            expandedStyle: { opacity: translate.interpolate({ inputRange: [0, distance], outputRange: [1, 0], extrapolate: "clamp" }) } };
    }

    function useFolderPageMotion(folderId: string | undefined) {
        const [progress] = useState(() => new Animated.Value(1));
        const previous = useRef(folderId);

        useEffect(() => {
            if (previous.current === folderId) return;
            previous.current = folderId;
            progress.setValue(0);
            animate(progress, 1, !!folderId);

            return () => progress.stopAnimation();
        }, [folderId]);

        return { opacity: progress, transform: [{ translateY: progress.interpolate({
            inputRange: [0, 1], outputRange: [folderId ? 24 : -24, 0], extrapolate: "clamp"
        }) }] };
    }

    function useFolderOverlayMotion(folderId: string | undefined) {
        const [retainedId, setRetainedId] = useState(folderId);
        const [progress] = useState(() => new Animated.Value(0));

        useEffect(() => {
            let cancelled = false;
            if (folderId) setRetainedId(folderId);
            animate(progress, folderId ? 1 : 0, !!folderId, 0, false, ({ finished }) => {
                if (finished && !cancelled && !folderId) setRetainedId(undefined);
            });

            return () => { cancelled = true; progress.stopAnimation(); };
        }, [folderId]);

        return { folderId: folderId ?? retainedId, backdropStyle: { opacity: progress },
            panelStyle: { transform: [{ translateY: progress.interpolate({
                inputRange: [0, 1], outputRange: [24, 0], extrapolate: "clamp"
            }) }] } };
    }

    return { AnimatedView: Animated.View, AnimatedPressable: Animated.createAnimatedComponent(Pressable),
        useDrawerMotion, useFolderPageMotion, useFolderOverlayMotion };
}
