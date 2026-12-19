import { app } from "../../../scripts/app.js";

if (!document.getElementById("moon-toggle-switch-style")) {
    const style = document.createElement("style");
    style.id = "moon-toggle-switch-style";
    style.textContent = `
        /* Classic LiteGraph mode: hide Vue anchor/overlay completely */
        .dom-widget:has(.moon-toggle-vue-anchor),
        .dom-widget .moon-toggle-vue-anchor,
        .dom-widget .moon-toggle-vue-overlay {
            display: none !important;
            pointer-events: none !important;
            visibility: hidden !important;
        }
        /* Vue mode: 0px lifecycle anchor inside .lg-node-widgets */
        .moon-toggle-vue-anchor {
            width: 100%;
            height: 0px;
            min-height: 0px;
            margin: 0;
            padding: 0;
            overflow: hidden;
            pointer-events: none;
        }
        /* Vue mode: overlay mounted directly on outer .lg-node shell */
        .moon-toggle-vue-overlay {
            position: absolute;
            inset: 0;
            pointer-events: none;
            z-index: 20;
            user-select: none;
        }
    `;
    document.head.appendChild(style);
}

function isVueNodesMode() {
    return Boolean(
        app.canvas?.vueNodesMode ||
        app.ui?.settings?.getSettingValue?.("Comfy.VueNodes.Enabled") ||
        document.querySelector(".comfy-vue-node, .vue-node, .lg-node")
    );
}

function neutralizeWidget(w) {
    if (!w) return;
    w.origType = w.type;
    w.type = "hidden";
    w.hidden = true;
    if (!w.options) w.options = {};
    w.options.hidden = true;
    w.computeSize = () => [0, -4];
    w.draw = () => {};
    w.mouse = () => false;
    w.clicked = () => false;
    if (w.inputEl) {
        w.inputEl.style.display = "none";
        w.inputEl.style.visibility = "hidden";
        w.inputEl.style.height = "0px";
        w.inputEl.style.pointerEvents = "none";
    }
}

function getSwitchInputEntries(node) {
    const entries = [];
    if (!node.inputs) return entries;
    for (let slotIndex = 0; slotIndex < node.inputs.length; slotIndex++) {
        const inp = node.inputs[slotIndex];
        if (inp?.name?.startsWith("input_")) {
            entries.push({ input: inp, slotIndex, switchIndex: entries.length });
        }
    }
    return entries;
}

function isSlotConnected(node, slotIndex) {
    if (typeof node.isInputConnected === "function") {
        return node.isInputConnected(slotIndex);
    }
    return node.inputs?.[slotIndex]?.link != null;
}

function getInputSlotLocalY(node, slotIndex, fallbackRowIndex) {
    const pos = typeof node.getInputPos === "function"
        ? node.getInputPos(slotIndex)
        : node.getConnectionPos?.(true, slotIndex);

    if (pos && !isNaN(pos[1]) && !isNaN(node.pos?.[1])) {
        return pos[1] - node.pos[1];
    }
    if (node.inputs?.[slotIndex]?.pos && !isNaN(node.inputs[slotIndex].pos[1])) {
        return node.inputs[slotIndex].pos[1];
    }
    return 14 + fallbackRowIndex * 20;
}

function getVueInputSlotLocalY(node, overlayEl, slotIndex, fallbackRowIndex, nodeEl) {
    // Preferred: measure the real Vue slot dot in the DOM. Both rects come from the
    // same frame, so pan/zoom lag between litegraph's ds and the CSS transform can't skew it.
    if (nodeEl) {
        const dot = nodeEl.querySelector(`[data-slot-key$="-${slotIndex}-input"]`);
        const overlayRect = overlayEl.getBoundingClientRect();
        if (dot && overlayRect.height > 0) {
            const r = dot.getBoundingClientRect();
            const scale = overlayRect.height / (overlayEl.offsetHeight || overlayRect.height) || 1;
            const y = (r.top + r.height / 2 - overlayRect.top) / scale;
            if (Number.isFinite(y)) return y;
        }
    }

    const pos = typeof node.getInputPos === "function"
        ? node.getInputPos(slotIndex)
        : node.getConnectionPos?.(true, slotIndex);

    const canvas = app.canvas;
    const canvasEl = canvas?.canvas;
    const ds = canvas?.ds;

    if (pos && !isNaN(pos[1]) && canvasEl && ds && ds.scale) {
        const canvasRect = canvasEl.getBoundingClientRect();
        const overlayRect = overlayEl.getBoundingClientRect();
        if (overlayRect.height > 0) {
            const dotScreenY = canvasRect.top + (pos[1] + ds.offset[1]) * ds.scale;
            return (dotScreenY - overlayRect.top) / ds.scale;
        }
    }

    return getInputSlotLocalY(node, slotIndex, fallbackRowIndex) + 37;
}

function getCustomLabel(node, index) {
    if (node.properties?.custom_labels?.[index]) {
        return node.properties.custom_labels[index];
    }
    return `Input ${index + 1}`;
}

function getSnugHeight(numRows) {
    return (numRows * 20) + 10;
}

app.registerExtension({
    name: "MoonNodes.ToggleSwitch",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "MoonToggleSwitch") return;

        function syncSockets(node) {
            const switchEntries = getSwitchInputEntries(node);
            if (switchEntries.length === 0) return;

            const firstShape = switchEntries[0].input?.shape;
            const targetShape = (firstShape !== undefined && firstShape !== 0) ? firstShape : 7;

            for (const { input } of switchEntries) {
                input.shape = targetShape;
                input.label = " ";
            }
        }

        function updateNodeSize(node) {
            const switchEntries = getSwitchInputEntries(node);
            const extraInputs = (node.inputs || []).filter(
                inp => !inp?.name?.startsWith("input_")
            ).length;
            const totalRows = Math.max(2, switchEntries.length) + extraInputs;

            const snugHeight = getSnugHeight(totalRows);
            const snugWidth = Math.max(node.size?.[0] || 160, 140);

            if (node.setSize) {
                node.setSize([snugWidth, snugHeight]);
            } else {
                node.size = [snugWidth, snugHeight];
            }
            node.min_size = [140, snugHeight];
        }

        function ensureValidSelectedIndex(node) {
            const valWidget = node.widgets?.find(w => w.name === "selected_index");
            if (!valWidget) return;

            const switchEntries = getSwitchInputEntries(node);
            const connectedEntries = switchEntries.filter(
                ({ slotIndex }) => isSlotConnected(node, slotIndex)
            );

            if (connectedEntries.length === 0) {
                if (valWidget.value >= switchEntries.length) {
                    valWidget.value = 0;
                }
                return;
            }

            const currentIsConnected = connectedEntries.some(
                ({ switchIndex }) => switchIndex === valWidget.value
            );

            if (!currentIsConnected) {
                const fallback = connectedEntries[0].switchIndex;
                valWidget.value = fallback;
                if (valWidget._state) valWidget._state.value = fallback;
                if (valWidget.callback) valWidget.callback(fallback);
            }
        }

        function handleDynamicInputs(node) {
            if (!node.inputs || node.inputs.length === 0) return;
            if (node._isConfiguring || node.configuring) return;
            if (app.configuringGraph) {
                // links may not be restored yet -> would look "unconnected"; retry once after load
                if (!node._moonRetry) {
                    node._moonRetry = setTimeout(() => { node._moonRetry = 0; handleDynamicInputs(node); }, 300);
                }
                return;
            }
            if (node._moonRebuilding) return;
            node._moonRebuilding = true;
            try {

            // Remove leftover unconnected selected_index socket from older saved workflows
            for (let i = node.inputs.length - 1; i >= 0; i--) {
                if (node.inputs[i]?.name === "selected_index" && !isSlotConnected(node, i)) {
                    node.removeInput(i);
                }
            }

            let switchEntries = getSwitchInputEntries(node);

            let maxConnectedSwitchIdx = -1;
            for (const { slotIndex, switchIndex } of switchEntries) {
                if (isSlotConnected(node, slotIndex)) {
                    maxConnectedSwitchIdx = switchIndex;
                }
            }

            const targetCount = Math.max(2, maxConnectedSwitchIdx + 2);

            while (switchEntries.length > targetCount) {
                const last = switchEntries[switchEntries.length - 1];
                node.removeInput(last.slotIndex);
                switchEntries = getSwitchInputEntries(node);
            }

            while (switchEntries.length < targetCount) {
                const nextIdx = switchEntries.length + 1;
                const newInput = node.addInput(`input_${nextIdx}`, "*");
                newInput.shape = 7;
                newInput.label = " ";
                switchEntries = getSwitchInputEntries(node);
            }

            if (node.properties?.custom_labels) {
                for (const k in node.properties.custom_labels) {
                    if (parseInt(k, 10) >= switchEntries.length) {
                        delete node.properties.custom_labels[k];
                    }
                }
            }

            ensureValidSelectedIndex(node);
            syncSockets(node);
            updateNodeSize(node);
            if (node.renderVueDOM) node.renderVueDOM();
            } finally {
                node._moonRebuilding = false;
            }
        }

        const origArrange = nodeType.prototype.arrange;
        if (origArrange) {
            nodeType.prototype.arrange = function () {
                origArrange.apply(this, arguments);
                const switchEntries = getSwitchInputEntries(this);
                let nextY = 14 + switchEntries.length * 20;
                for (let i = 0; i < (this.inputs?.length || 0); i++) {
                    const inp = this.inputs[i];
                    if (!inp?.name?.startsWith("input_") && inp?.pos) {
                        inp.pos[1] = nextY;
                        nextY += 20;
                    }
                }
            };
        }

        nodeType.prototype.computeSize = function () {
            const switchCount = getSwitchInputEntries(this).length || 2;
            const extraCount = (this.inputs || []).filter(
                inp => !inp?.name?.startsWith("input_")
            ).length;
            return [140, getSnugHeight(switchCount + extraCount)];
        };

        nodeType.prototype.onResize = function (size) {
            const switchCount = getSwitchInputEntries(this).length || 2;
            const extraCount = (this.inputs || []).filter(
                inp => !inp?.name?.startsWith("input_")
            ).length;
            const minH = getSnugHeight(switchCount + extraCount);
            if (size[0] < 140) size[0] = 140;
            if (size[1] < minH) size[1] = minH;
        };

        const origConfigure = nodeType.prototype.configure;
        nodeType.prototype.configure = function () {
            this._isConfiguring = true;
            try {
                if (origConfigure) {
                    origConfigure.apply(this, arguments);
                }
            } finally {
                this._isConfiguring = false;
            }

            this.show_slot_names = false;
            handleDynamicInputs(this);
            syncSockets(this);
            updateNodeSize(this);
            if (this.renderVueDOM) this.renderVueDOM();
        };

        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            onNodeCreated?.apply(this, arguments);
            const node = this;

            node.show_slot_names = false;
            node.properties = node.properties || {};
            node.properties.custom_labels = node.properties.custom_labels || {};

            const getValWidget = () => node.widgets?.find(w => w.name === "selected_index");
            neutralizeWidget(getValWidget());

            handleDynamicInputs(node);
            syncSockets(node);
            updateNodeSize(node);

            // ==========================================
            // VUE FRONTEND ANCHOR + ALIGNED OVERLAY
            // ==========================================
            const domAnchor = document.createElement("div");
            domAnchor.className = "moon-toggle-vue-anchor";
            node.domContainer = domAnchor;

            const overlayEl = document.createElement("div");
            overlayEl.className = "moon-toggle-vue-overlay";
            node._vueOverlay = overlayEl;

            let observedNodeEl = null;
            let nodeResizeObserver = null;
            let syncRafId = 0;

            function collapseEmptyWidgetSpace(nodeEl) {
                let topWidgetBranch = null;
                let cur = domAnchor.parentElement;
                while (cur && cur !== nodeEl) {
                    if (cur.contains(overlayEl)) break;
                    if (cur.textContent.trim() !== "") break;
                    if (cur.querySelector("[data-slot-key]")) break;
                    topWidgetBranch = cur;
                    cur = cur.parentElement;
                }
                if (topWidgetBranch) {
                    topWidgetBranch.style.display = "none";
                }
            }

            function syncVueOverlayLayout() {
                if (!domAnchor.isConnected || !isVueNodesMode()) {
                    overlayEl.style.display = "none";
                    return;
                }

                const nodeEl = domAnchor.closest(".lg-node, .comfy-vue-node, .vue-node, [data-node-id]");
                if (!nodeEl) {
                    overlayEl.style.display = "none";
                    return;
                }

                collapseEmptyWidgetSpace(nodeEl);

                if (overlayEl.parentElement !== nodeEl) {
                    nodeEl.appendChild(overlayEl);
                }

                if (observedNodeEl !== nodeEl) {
                    if (nodeResizeObserver) nodeResizeObserver.disconnect();
                    observedNodeEl = nodeEl;
                    nodeResizeObserver = new ResizeObserver(() => scheduleVueSync());
                    nodeResizeObserver.observe(nodeEl);
                    watchShell(nodeEl);
                }

                if (node.flags?.collapsed || nodeEl.offsetHeight < 48) {
                    overlayEl.style.display = "none";
                    return;
                }

                overlayEl.style.display = "block";

                const rows = overlayEl.children;
                for (let r = 0; r < rows.length; r++) {
                    const row = rows[r];
                    const slotIdx = parseInt(row.dataset.slotIndex || String(r), 10);
                    const centerY = getVueInputSlotLocalY(node, overlayEl, slotIdx, r, nodeEl);

                    const newTop = Math.round((centerY - 9) * 10) / 10;
                    if (Math.abs((parseFloat(row.style.top) || 0) - newTop) > 0.2) {
                        row.style.top = `${newTop}px`;
                    }
                }
            }

            function scheduleVueSync() {
                if (syncRafId) cancelAnimationFrame(syncRafId);
                syncRafId = requestAnimationFrame(() => {
                    syncRafId = 0;
                    syncVueOverlayLayout();
                });
            }

            const anchorObserver = new ResizeObserver(() => {
                scheduleVueSync();
            });
            anchorObserver.observe(domAnchor);

            // Vue can unmount/re-mount the node shell (collapse, subgraph enter/exit,
            // re-render) without any size change, which orphans the overlay. Watch for that.
            let shellMutationObserver = null;
            function watchShell(nodeEl) {
                if (shellMutationObserver) shellMutationObserver.disconnect();
                shellMutationObserver = new MutationObserver(() => {
                    if (overlayEl.parentElement !== nodeEl) scheduleVueSync();
                });
                shellMutationObserver.observe(nodeEl, { childList: true });
            }
            // Cheap watchdog for the "anchor moved to a brand-new shell" case.
            const healTimer = setInterval(() => {
                if (!node.graph) return; // node removed
                if (!isVueNodesMode() || !domAnchor.isConnected) return;
                const shell = domAnchor.closest(".lg-node, .comfy-vue-node, .vue-node, [data-node-id]");
                if (shell && (overlayEl.parentElement !== shell || overlayEl.children.length === 0)) {
                    if (overlayEl.children.length === 0) node.renderVueDOM?.();
                    scheduleVueSync();
                }
            }, 750);
            const prevOnRemoved = node.onRemoved;
            node.onRemoved = function () {
                clearInterval(healTimer);
                nodeResizeObserver?.disconnect();
                anchorObserver.disconnect();
                shellMutationObserver?.disconnect();
                overlayEl.remove();
                return prevOnRemoved?.apply(this, arguments);
            };

            function updateActiveVisuals(newIndex) {
                const valWidget = getValWidget();
                const switchEntries = getSwitchInputEntries(node);
                const target = switchEntries.find(e => e.switchIndex === newIndex);
                if (!target || !isSlotConnected(node, target.slotIndex)) return;

                if (valWidget) {
                    valWidget.value = newIndex;
                    if (valWidget._state) valWidget._state.value = newIndex;
                    if (valWidget.callback) valWidget.callback(newIndex);
                }

                const rows = overlayEl.children;
                for (let r = 0; r < rows.length; r++) {
                    const row = rows[r];
                    const connected = row.dataset.connected === "1";
                    const active = connected && (r === newIndex);
                    const rPill = row.querySelector(".moon-pill");
                    const rDot = row.querySelector(".moon-dot");
                    const rLabel = row.querySelector(".moon-label");

                    if (rPill) {
                        rPill.style.border = active
                            ? "1px solid #475a6e"
                            : (connected ? "1px solid #333333" : "1px solid #262626");
                        rPill.style.backgroundColor = active
                            ? "#222830"
                            : (connected ? "#181818" : "#141414");
                    }
                    if (rDot) {
                        rDot.style.left = active ? "16px" : "2px";
                        rDot.style.backgroundColor = active
                            ? "#7d99af"
                            : (connected ? "#2d2d2d" : "#202020");
                    }
                    if (rLabel) {
                        rLabel.style.color = active
                            ? "#ffffff"
                            : (connected ? "#777777" : "#484848");
                    }
                }
                if (node.setDirtyCanvas) node.setDirtyCanvas(true, true);
                if (app.graph?.change) app.graph.change();
            }

            node.renderVueDOM = function () {
                overlayEl.innerHTML = "";
                const valWidget = getValWidget();
                const curSelected = valWidget ? valWidget.value : 0;
                const switchEntries = getSwitchInputEntries(node);

                for (const { slotIndex, switchIndex: i } of switchEntries) {
                    const connected = isSlotConnected(node, slotIndex);
                    const isSelected = connected && (curSelected === i);
                    const currentLabelText = getCustomLabel(node, i);

                    const row = document.createElement("div");
                    row.dataset.slotIndex = String(slotIndex);
                    row.dataset.connected = connected ? "1" : "0";
                    row.style.position = "absolute";
                    row.style.left = "16px";
                    row.style.top = `${14 + i * 20 - 10}px`;
                    row.style.height = "20px";
                    row.style.maxWidth = "calc(100% - 82px)";
                    row.style.display = "flex";
                    row.style.alignItems = "center";
                    row.style.gap = "8px";
                    row.style.pointerEvents = "none";
                    row.style.opacity = connected ? "1" : "0.45";

                    const pill = document.createElement("div");
                    pill.className = "moon-pill";
                    pill.style.width = "28px";
                    pill.style.height = "14px";
                    pill.style.borderRadius = "7px";
                    pill.style.position = "relative";
                    pill.style.boxSizing = "border-box";
                    pill.style.border = isSelected
                        ? "1px solid #475a6e"
                        : (connected ? "1px solid #333333" : "1px solid #262626");
                    pill.style.backgroundColor = isSelected
                        ? "#222830"
                        : (connected ? "#181818" : "#141414");
                    pill.style.flexShrink = "0";
                    pill.style.pointerEvents = connected ? "auto" : "none";
                    pill.style.cursor = connected ? "pointer" : "default";

                    const dot = document.createElement("div");
                    dot.className = "moon-dot";
                    dot.style.width = "8px";
                    dot.style.height = "8px";
                    dot.style.borderRadius = "50%";
                    dot.style.position = "absolute";
                    dot.style.top = "2px";
                    dot.style.left = isSelected ? "16px" : "2px";
                    dot.style.backgroundColor = isSelected
                        ? "#7d99af"
                        : (connected ? "#2d2d2d" : "#202020");

                    pill.appendChild(dot);

                    if (connected) {
                        ["pointerdown", "mousedown"].forEach(ev => {
                            pill.addEventListener(ev, e => e.stopPropagation());
                        });
                        pill.onclick = (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            updateActiveVisuals(i);
                        };
                    }

                    const label = document.createElement("span");
                    label.className = "moon-label";
                    label.innerText = currentLabelText;
                    label.style.fontSize = "11px";
                    label.style.fontFamily = "sans-serif";
                    label.style.color = isSelected
                        ? "#ffffff"
                        : (connected ? "#777777" : "#484848");
                    label.style.userSelect = "none";
                    label.style.overflow = "hidden";
                    label.style.textOverflow = "ellipsis";
                    label.style.whiteSpace = "nowrap";
                    label.style.pointerEvents = "auto";
                    label.style.cursor = connected ? "pointer" : "default";
                    label.title = connected
                        ? "Click to select, double-click to rename"
                        : "Connect an input to enable (double-click to rename)";

                    if (connected) {
                        ["pointerdown", "mousedown"].forEach(ev => {
                            label.addEventListener(ev, e => e.stopPropagation());
                        });
                        label.onclick = (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            updateActiveVisuals(i);
                        };
                    }

                    label.ondblclick = (e) => {
                        e.preventDefault();
                        e.stopPropagation();

                        const input = document.createElement("input");
                        input.type = "text";
                        input.value = getCustomLabel(node, i);
                        input.style.width = "85px";
                        input.style.height = "16px";
                        input.style.fontSize = "11px";
                        input.style.fontFamily = "sans-serif";
                        input.style.backgroundColor = "#111111";
                        input.style.color = "#ffffff";
                        input.style.border = "1px solid #61afef";
                        input.style.borderRadius = "3px";
                        input.style.padding = "0 4px";
                        input.style.outline = "none";
                        input.style.boxSizing = "border-box";
                        input.style.zIndex = "100";
                        input.style.pointerEvents = "auto";

                        ["keydown", "keyup", "keypress", "pointerdown", "mousedown", "click", "dblclick"].forEach(ev => {
                            input.addEventListener(ev, evt => evt.stopPropagation());
                        });

                        let finished = false;
                        const finish = (save) => {
                            if (finished) return;
                            finished = true;
                            if (save) {
                                const trimmed = input.value.trim();
                                if (!node.properties) node.properties = {};
                                if (!node.properties.custom_labels) node.properties.custom_labels = {};
                                if (trimmed && trimmed !== `Input ${i + 1}`) {
                                    node.properties.custom_labels[i] = trimmed;
                                } else {
                                    delete node.properties.custom_labels[i];
                                }
                            }
                            label.innerText = getCustomLabel(node, i);
                            if (input.parentNode) {
                                input.parentNode.replaceChild(label, input);
                            }
                            if (node.setDirtyCanvas) node.setDirtyCanvas(true, true);
                            if (app.graph?.change) app.graph.change();
                        };

                        input.onkeydown = (ke) => {
                            if (ke.key === "Enter") {
                                ke.preventDefault();
                                finish(true);
                            } else if (ke.key === "Escape") {
                                ke.preventDefault();
                                finish(false);
                            }
                        };

                        input.onblur = () => finish(true);

                        if (label.parentNode) {
                            label.parentNode.replaceChild(input, label);
                        }
                        input.focus();
                        input.select();
                    };

                    row.appendChild(pill);
                    row.appendChild(label);
                    overlayEl.appendChild(row);
                }

                scheduleVueSync();
                setTimeout(scheduleVueSync, 40);
                setTimeout(scheduleVueSync, 160);
            };

            const domW = node.addDOMWidget("toggle_switch_vue_ui", "div", domAnchor, {
                getValue() { return ""; },
                setValue() {},
                computeSize() {
                    return [0, -4];
                }
            });
            if (domW) {
                domW.mouse = () => false;
                domW.clicked = () => false;
                domW.computeSize = () => [0, -4];
            }

            node.renderVueDOM();
        };

        const onConnectionsChange = nodeType.prototype.onConnectionsChange;
        nodeType.prototype.onConnectionsChange = function (type) {
            onConnectionsChange?.apply(this, arguments);
            if (this._isConfiguring || this.configuring) return;

            if (type === 1) {
                handleDynamicInputs(this);
            }
        };

        // ==========================================
        // CLASSIC CANVAS DRAWING (Directly beside inlets)
        // ==========================================
        nodeType.prototype.onDrawForeground = function (ctx) {
            if (this.flags.collapsed) return;
            if (isVueNodesMode()) return;

            const valWidget = this.widgets?.find(w => w.name === "selected_index");
            const selectedIdx = valWidget ? valWidget.value : 0;
            const switchEntries = getSwitchInputEntries(this);

            const pillX = 18;
            const pillW = 28;
            const pillH = 14;
            const pillRadius = 7;

            ctx.save();

            for (const { slotIndex, switchIndex: i } of switchEntries) {
                const connected = isSlotConnected(this, slotIndex);
                const isSelected = connected && (selectedIdx === i);

                const localY = getInputSlotLocalY(this, slotIndex, i);
                const pillY = localY - (pillH / 2);

                ctx.beginPath();
                if (ctx.roundRect) {
                    ctx.roundRect(pillX, pillY, pillW, pillH, pillRadius);
                } else {
                    ctx.rect(pillX, pillY, pillW, pillH);
                }
                ctx.fillStyle = isSelected
                    ? "#222830"
                    : (connected ? "#181818" : "#141414");
                ctx.fill();

                ctx.lineWidth = 1.2;
                ctx.strokeStyle = isSelected
                    ? "#475a6e"
                    : (connected ? "#333333" : "#262626");
                ctx.stroke();

                const dotRadius = 4;
                const dotY = pillY + (pillH / 2);
                const dotX = isSelected ? (pillX + pillW - 6) : (pillX + 6);

                ctx.beginPath();
                ctx.arc(dotX, dotY, dotRadius, 0, Math.PI * 2);
                ctx.fillStyle = isSelected
                    ? "#7d99af"
                    : (connected ? "#2d2d2d" : "#202020");
                ctx.fill();

                const labelText = getCustomLabel(this, i);
                ctx.font = "11px sans-serif";
                ctx.fillStyle = isSelected
                    ? "#ffffff"
                    : (connected ? "#777777" : "#484848");
                ctx.fillText(labelText, pillX + pillW + 8, localY + 4);
            }

            ctx.restore();
        };

        // --- Single Click on Classic Canvas ---
        nodeType.prototype.onMouseDown = function (event, localPos) {
            if (isVueNodesMode()) return;

            const pillX = 18;
            const pillH = 14;
            const rowClickableWidth = 120;
            const switchEntries = getSwitchInputEntries(this);

            for (const { slotIndex, switchIndex: i } of switchEntries) {
                if (!isSlotConnected(this, slotIndex)) continue;

                const localY = getInputSlotLocalY(this, slotIndex, i);
                const pillY = localY - (pillH / 2);

                if (
                    localPos[0] >= pillX - 2 &&
                    localPos[0] <= pillX + rowClickableWidth &&
                    localPos[1] >= pillY - 4 &&
                    localPos[1] <= pillY + pillH + 4
                ) {
                    const valWidget = this.widgets?.find(w => w.name === "selected_index");
                    if (valWidget) {
                        valWidget.value = i;
                        if (valWidget._state) valWidget._state.value = i;
                        if (valWidget.callback) valWidget.callback(i);
                    }

                    if (this.renderVueDOM) this.renderVueDOM();
                    if (typeof this.setDirtyCanvas === "function") {
                        this.setDirtyCanvas(true, true);
                    }
                    if (app.graph?.change) {
                        app.graph.change();
                    }
                    return true;
                }
            }
        };

        // --- Double Click on Classic Canvas (Rename Input) ---
        nodeType.prototype.onDblClick = function (event, localPos) {
            if (isVueNodesMode()) return;

            const switchEntries = getSwitchInputEntries(this);

            for (const { slotIndex, switchIndex: i } of switchEntries) {
                const localY = getInputSlotLocalY(this, slotIndex, i);
                const pillY = localY - 7;

                if (
                    localPos[0] >= 50 &&
                    localPos[0] <= this.size[0] - 10 &&
                    localPos[1] >= pillY - 4 &&
                    localPos[1] <= pillY + 18
                ) {
                    const currentLabel = getCustomLabel(this, i);
                    const newLabel = window.prompt(`Rename Input ${i + 1}:`, currentLabel);
                    if (newLabel !== null) {
                        const trimmed = newLabel.trim();
                        if (!this.properties) this.properties = {};
                        if (!this.properties.custom_labels) this.properties.custom_labels = {};

                        if (trimmed && trimmed !== `Input ${i + 1}`) {
                            this.properties.custom_labels[i] = trimmed;
                        } else {
                            delete this.properties.custom_labels[i];
                        }

                        this.setDirtyCanvas(true, true);
                        if (this.renderVueDOM) this.renderVueDOM();
                        if (app.graph?.change) app.graph.change();
                    }
                    return true;
                }
            }
        };
    }
});