let contextStack = [];
let activeRender = null;

// Follow nested render results until a builder actually creates the DOM.
function mount(output, parent) {
    if (Array.isArray(output)) {
        for (const child of output) mount(child, parent);
    } else if (typeof output === "function") {
        const result = output(parent);

        if (result?.type === "RENDER") {
            mount(result.dom, result.parent ?? parent);
        }
    } else if (typeof output === "string" || typeof output === "number") {
        parent.append(String(output));
    }
}

function useValue(defaultValue) {
    let value = defaultValue;
    const entries = new Set();

    const get = () => value;

    function set(newValue, refreshUI = true, debug = false) {
        value = newValue;
        if (!refreshUI) return;

        // An outer update can remove and recreate inner subscriptions.
        for (const entry of [...entries]) {
            if (entries.has(entry)) entry.update();
        }
    }

    function render(fn, debug = false) {
        const context = [...contextStack];

        return parent => {
            const start = document.createComment("render");
            const end = document.createComment("/render");
            const children = new Set();
            const entry = { update, dispose, children };

            function clearChildren() {
                for (const child of children) child.dispose();
                children.clear();
            }

            function dispose() {
                entries.delete(entry);
                clearChildren();
            }

            function update() {
                const container = start.parentNode;

                if (!container || end.parentNode !== container) {
                    dispose();
                    return;
                }

                clearChildren();

                while (start.nextSibling !== end) {
                    start.nextSibling.remove();
                }

                const previousRender = activeRender;
                const previousContext = contextStack;
                const tail = container.lastChild;

                activeRender = entry;
                contextStack = context;

                try {
                    mount(fn(value), container);
                } finally {
                    activeRender = previousRender;
                    contextStack = previousContext;

                    // buildUI appends at the end. Keep siblings in place.
                    if (tail === end) {
                        container.append(end);
                    } else {
                        while (tail.nextSibling) {
                            container.insertBefore(tail.nextSibling, end);
                        }
                    }
                }
            }

            return {
                type: "RENDER",
                parent,
                dom: () => {
                    activeRender?.children.add(entry);
                    entries.add(entry);

                    parent.append(start, end);
                    update();
                }
            };
        };
    }

    return { get, set, render };
}

const withStore = (key, makeFunction, componentFunction) => props => {
    const store = makeFunction(props);

    contextStack.push({ key, store });

    try {
        return componentFunction({ ...props, store });
    } finally {
        contextStack.pop();
    }
};

function useStore(key) {
    for (let i = contextStack.length - 1; i >= 0; i--) {
        if (contextStack[i].key == key) {
            return contextStack[i].store;
        }
    }

    return null;
}

export { useValue, withStore, useStore };