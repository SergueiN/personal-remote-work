# useValue + buildUI — Development Guide

> **Purpose of this file:** read this *instead* of the source. It contains the full
> contract, the re-render semantics, working examples, and the pitfalls that will
> bite you. After reading this you should be able to write UI code in this stack
> without opening `useValue.js` or `buildUI.js`.

**Source files**

| File | Exports |
|---|---|
| `js/util/useValue.js` | `useValue`, `withStore`, `useStore` |
| `js/util/buildUI.js` | `buildUI`, `el`, `useRef`, tag helpers (`_div`, `_button`, …) |

Supporting utilities used in examples: `api` (`js/util/api.js` — `api.get`,
`api.post`, `api.navigateWithPOST`), `navigate` (`js/util/navigate.js`).

---

## 1. Mental model (read this first)

1. **Everything is a plain function. There is no framework, no classes, no virtual DOM.**
   - A **value** is a small object `{get, set, render}` holding one piece of state.
   - A **DOM builder** is a function `(parentElement) => element` that creates and appends an element.
   - A **component** is a function `({props}) => [children...]` that returns an array of builders.
   - A **store** is a plain object `{state, ...actions}` bundling values + business logic.
2. **Reactivity is subscription-based and surgical.** `value.render(fn)` registers a
   *view region*. When `value.set(newVal)` runs, **only** the containers registered
   for that value are cleared and rebuilt. Everything else on the page is untouched.
3. **A rebuild is a full replacement of its container.** The container of a
   `render` subscription is the element the subscription is a *child of*. On `set()`
   that element's `innerHTML` is wiped and `fn(newValue)`'s output is drawn into it.
   **The render function must rebuild the entire content of that container**,
   including buttons and inputs.
4. **Stores live in a context stack.** `withStore(key, factory, component)` pushes
   `{key, store}` around the component call; `useStore(key)` pops the closest match.
   This is how a child store/component reads a parent store without prop drilling.
5. **The mount point is explicit:** `buildUI(container, children)()` — note the
   trailing `()`: `buildUI` returns a mount function, and you call it immediately
   inside the outermost component.

---

## 2. Quickstart

```js
// assume useValue, withStore, useStore   -> from util/useValue.js
// assume buildUI, _div, _span, _button, useRef -> from util/buildUI.js

// One reactive value, one view region.
const count = useValue(0);

buildUI("main", [                                  // "main" = id of the page's <div id="main">
    _div({class: "counter"}, [
        _div({class: "value-slot"}, [
            // VIEW REGION: re-rendered (wiped + rebuilt) on every count.set(...)
            count.render((value) =>                 // value = the NEW value
                _span({class: "big"}, [String(value)])
            )
        ]),
        _button({class: "inc", onClick: () => count.set(count.get() + 1)}, ["+"]),
        _button({class: "dec", onClick: () => count.set(count.get() - 1)}, ["-"]),
    ])
])();   // <-- the trailing () performs the mount
```

How this works:

- `_div(...)`, `_button(...)` return **builders** (not elements). Nothing is in the
  DOM yet.
- `buildUI("main", [...])()` clears `#main`, then calls each child builder with
  `#main` as the parent. Builders append their element to the parent they receive.
- `count.render(fn)` is also a builder. When called with its parent (the
  `.value-slot` div), it registers an *entry point*: `container = .value-slot`,
  `renderFunction = fn`, then calls `fn(currentValue)` once and draws the result.
- Clicking `+` calls `count.set(1)` → the `.value-slot` div is wiped and
  `fn(1)`'s result is drawn into it. The two buttons (siblings, outside the
  region) are never touched.

### The render-function contract (memorize this)

`value.render(fn)` — `fn` receives the **new value** and **must return exactly one of**:

| Return | Meaning |
|---|---|
| `null` | render nothing (the container is emptied) |
| a builder function `(containerEl) => …` | its output is drawn into the container (usually a tag helper call or a component call) |
| an array of builders (nested arrays OK, they are flattened) | each is drawn into the container |

```js
// conditional rendering — the standard idiom (see printControls.js):
IsReleasingLock.render((isReleasing) => isReleasing ?
    _div({class: "btn"}, [Loader({color: "#333", background: "#ddd"})])
:
    _button({class: "btn", onClick: releaseLock}, [`🔒 Unlock`])
)

// multi-region:
view.render((view) => {
    if (view == "A") return [SectionA(), SectionB()];
    return null;            // <-- MUST be explicit null, never a bare fall-through
})
```

---

## 3. API reference

### `useValue(defaultValue)` → `{get, set, render}`

```js
const v = useValue(initial);

v.get();                          // -> current value (always up to date)

v.set(newValue);                  // update + re-render all registered view regions
v.set(newValue, false);           // 2nd arg refreshUI=false: update value only, no UI rebuild
v.set(newValue, true, true);      // 3rd arg debug: accepted, currently a no-op

v.render(fn);                     // -> a builder (child) that subscribes a view region.
                                  //    See "render-function contract" above.
```

- A value may have **multiple** view regions (e.g. a badge in a header + a panel in
  the body). `set()` re-renders all of them.
- `get()` is a plain read — safe to use anywhere, including in other render
  functions and in event handlers.
- Values are cheap. Create them inside store factories (see §5), not at module top
  level unless they are truly global singletons.

### `buildUI(container, children)` → mount function

```js
const mount = buildUI(container, children);   // returns a function; nothing happens yet
mount();                                      // clears container, draws children
buildUI("main", [...])();                     // the idiom: call immediately
```

- `container`: an **element id string** (`"main"` → `document.getElementById`) or
  an element.
- `children`: an array (or a single child). Each child is one of:
  - a **builder function** → called with the container element
    (tag helpers, `value.render(...)` results, components returning builders)
  - a **string / number** → set via `container.innerHTML = …` (see pitfall P4)
  - falsy (`false`, `null`, `undefined`, `""`) → skipped; **`0` renders as "0"**
- **Clears the container's innerHTML first** — the children must be the complete
  content of that container.
- The returned RENDER protocol (`{type: "RENDER", dom, parent}`) is internal; you
  never build it by hand.

### `el(tag, attributes, children)` → builder

The primitive behind all tag helpers. Returns `(parentContainer) => element`.

**Reserved attributes** (treated specially):

| Attribute | Effect |
|---|---|
| `class` | sets `className` |
| `onClick` / `onclick` | `addEventListener("click", fn)` |
| `onChange` / `onchange` | `addEventListener("change", fn)` |
| `style` | **object** of style props: `style: {width: "100%", "text-align": "center"}` |
| `ref` | `useRef` holder — after drawing, `ref.current` is the element |
| `onLoad` / `onload` | called **after** the element's children are drawn |

**Every other attribute is assigned as an element property**:
`element[key] = value`. So `id`, `name`, `value`, `placeholder`, `checked`,
`disabled`, `href`, `src`, `type`, `title`, … all work as-is.

**Children** rules are the same as `buildUI` (builders / string / number / falsy).

**Tag helpers** (all have the signature `(attr, children) => builder`):

```
_div  _button  _span  _a  _p  _strong  _center  _label  _img(attr)
_h1 … _h6
_table _thead _tbody _tr _td _th
_ul  _ol  _li  _hr  _br()  _form
_input(attr, children)      // generic
_text(attr, children)       // <input type="text">
_radio(attr, children)      // <input type="radio">
_checkbox(attr, children)   // <input type="checkbox">
_hidden(attr, children)     // <input type="hidden">
_select(attr, children)     // use with _option children
_option(attr, children)
_textarea(attr, children)
_main(attr, children)        // <main>
_small(attr, children)       // <small>
_section(attr, children)     // <section>
_nav(attr, children)         // <nav>
_dialog(attr, children)      // <dialog>
```

**Missing a tag?** Do *not* sprinkle raw `el('tag', ...)` calls through the
component files. Add a `_tag` helper at the **end of `public/js/util/buildUI.js`**
(next to the other helpers, before the final `export {...}`), add it to that
export list, and add it to the list above. Components should only ever import
named tag helpers (`_div`, `_main`, …), never `el` itself.

### `useRef(initialValue = null)` → `{current: initialValue}`

```js
const inputRef = useRef(null);

// later, in markup:
_text({ref: inputRef, id: "search", placeholder: "Search..."})

// after mount (e.g. in an event handler):
inputRef.current.value   // the live DOM element
```

Use it for DOM access that the attribute API doesn't cover (reading values,
focusing, `addEventListener` for events other than click/change — see P3).

### `withStore(key, makeStore, component)` → Component

```js
const MakeCounterStore = (props) => {
    const state = {
        count: useValue(0),
        name:  useValue("world"),
    };
    return {
        state,
        increment: () => state.count.set(state.count.get() + 1),
        greeting:  () => `Hello, ${state.name.get()}!`,
    };
};

const CounterPage = withStore("counterStore", MakeCounterStore, ({store, ...props}) => {
    const {state, increment} = store;
    return [
        _h2({}, [state.greeting()]),
        _div({class: "slot"}, [
            state.count.render((value) => _span({}, [String(value)]))
        ]),
        _button({onClick: increment}, ["+1"]),
    ];
});

buildUI("main", [CounterPage({})])();   // mount: call the component, it returns children
```

- `key`: unique string for this store type (e.g. `"printManagerStore"`).
- `makeStore(props)`: **the store factory** — creates `useValue`s and plain data,
  returns `{state, ...actions}`. Runs **every time the component is called**
  (see P1).
- `component({store, ...props})`: receives the store under `store` plus whatever
  props you passed. Returns an array of children (builders, component calls,
  strings) — the same child rules as `buildUI`.
- While the component (and anything it synchronously calls, including child store
  factories) runs, `{key, store}` is on the **context stack**, so `useStore(key)`
  works anywhere in that call tree.

### `useStore(key)` → store | `null`

```js
const parent = useStore("pageLayoutStore");   // closest store with this key
if (!parent) return null;                     // not in scope — guard if unsure
const carrier = parent.state.SelectedCarrier.get();
```

- Searches the context stack **top-down** (nearest store wins) — same key nested
  twice, the inner one shadows the outer one.
- Valid **only inside a `withStore` scope**: component bodies and store factories
  that are called synchronously within that scope. Not valid in event handlers or
  after an `await` (the stack is already unwound there — capture what you need in
  the factory closure instead).
- Typical use: a **child store factory** reading a **parent store's state**
  (`paperSelection.js` reads `pageLayoutStore` + `printManagerStore`).

---

## 4. What happens on `set()` — the re-render pipeline

This is the part that makes "read the doc, not the code" true. When
`value.set(newValue)` runs with `refreshUI !== false`:

1. For **each registered entry point** of this value (in registration order):
   1. All *tree descendants* of the entry point are marked `deleted`. Descendants
      are entry points of **other** values whose `.render(...)` was created *inside*
      this region's `fn` (e.g. `SelectedPaper.render` inside `CurrentView`'s
      region). On their next `set()`, those stale entry points are pruned from
      their arrays — this is how the system avoids orphaned re-renders of a
      subtree that is about to be rebuilt.
   2. The entry point's **context stack snapshot** (captured when
      `.render(fn)` was called) is restored, so `useStore(...)` calls made inside
      `fn` during this rebuild still resolve to the right stores.
   3. `dom = fn(newValue)` — your render function runs with the new value.
   4. `container.innerHTML = ""` — the region's container is **wiped**.
   5. `dom` (or each item of the flattened `dom` array) is called with the
      container, rebuilding it.
2. The previous context stack is restored.

Consequences:

- **Rebuilds are synchronous** and happen inside your `set()` call — any code
  after `set()` sees the new DOM.
- A rebuild of a parent region **re-runs the component calls inside it**
  (`JobList(...)`, `PrintManager({...})`, …). That is why store factories must be
  idempotent-ish and cheap (P1).
- `fn` can read *other* values via `.get()` and even create new `.render(...)`
  subscriptions — those become children of this region and are rebuilt together
  with it.

---

## 5. Patterns used in this codebase

### 5.1 Page = outermost `withStore` + `buildUI` mount

```js
const MakePageLayoutStore = () => {
    const state = {
        CurrentView:   useValue("PRINT_MANAGER"),
        SelectedCarrier: useValue(preloadedSelectedCarrier),   // "preloaded" = PHP-injected global
    };
    return { state };
};

const PageLayout = withStore("pageLayoutStore", MakePageLayoutStore, ({store}) => {
    const {state: {CurrentView, SelectedCarrier}} = store;

    buildUI("main", [
        _h1({class: "text-center pb-8"}, "Document Print Manager"),
        CarrierContainer(),                              // plain component call
        _div({id: "printManagerContainer"}, [
            CurrentView.render((view) => {               // VIEW SWITCHER idiom
                if (view == "PRINT_MANAGER") {
                    return [
                        JobList({carrier: SelectedCarrier.get().code}),
                        PrintManager({carrierCode: SelectedCarrier.get().code}),
                    ];
                }
                return null;
            })
        ])
    ])();
});

PageLayout();   // bootstrap at the bottom of the script (or from the HTML)
```

### 5.2 Nested stores with `useStore` (parent → child)

```js
// parent store (created by withStore("printManagerStore", ...)) exposes state.SelectedPaper

const MakePaperSelectionStore = () => {
    const {state: {SelectedCarrier}} = useStore("pageLayoutStore");    // grandparent
    const {state: {SelectedPaper}}   = useStore("printManagerStore");  // parent

    const state = {
        IsLoading: useValue(preloadedPapers == null),
        papers:   preloadedPapers || [],
    };

    const loadPapers = async () => {
        const result = await api.get("documentPrintManager/paperListForCarrier.php",
                                     {carrier: SelectedCarrier.get().code});
        if (result.errorCode === 0) state.papers = result.papers;
        state.IsLoading.set(false);
    };
    if (preloadedPapers == null) loadPapers();

    return {
        state,
        selectPaper: (paper) => SelectedPaper.set(paper),   // action on PARENT's value is fine
    };
};

const PaperSelection = () => {                               // component (called inside the scope)
    const {state, selectPaper} = MakePaperSelectionStore();
    return [
        _h3({class: "text-center pt-8"}, "Paper Type"),
        _div({id: "paperContainer"}, [
            state.IsLoading.render((isLoading) => isLoading ?
                Loader({color: "rgb(34, 54, 73)", background: "#ccc", size: "32px", padding: "8px"})
            :
                _div({class: "paper-selection-container"}, state.papers.map((paper) =>
                    _label({class: "paper-card"}, [
                        _div({}, [
                            _radio({name: "paperType",
                                   checked: SelectedPaper.get() && paper.paperSize == SelectedPaper.get().paperSize,
                                   onChange: (e) => e.target.checked && selectPaper(paper)}),
                            _span({class: "text-xl pl-1"}, paper.paperSize)
                        ]),
                        _div({}, `<strong>${paper.totalDocCount}</strong> documents`)
                    ])
                ))
            )
        ]),
    ];
};
```

### 5.3 Store passed as prop (no `withStore`)

Used when a store is created **once at a higher level** and shared with several
siblings (`documentPrintJob/pageLayout.js`):

```js
const MakePageLayoutStore = () => {
    const stores = jobItemGridStores.map((s) => s);   // created ONCE here
    return { state: { jobItemGridStores: stores } };
};

const PageLayout = () => {
    const {state: {jobItemGridStores}} = MakePageLayoutStore();
    buildUI("main", _div({id: "contentContainer"}, [
        PrintControls({jobItemGridStores}),                       // siblings share the stores
        jobItemGridStores.map((gridStore) => JobItemGrid(gridStore))
    ]))();
};
```

**Choose:** `withStore`/`useStore` for hierarchical parent→child access;
store-as-prop for fan-out to siblings / when you want a single, long-lived instance.

### 5.4 Async action with boolean state

```js
finalizeChecks: async () => {
    state.IsFinalizing.set(true);                  // UI immediately shows "working"

    const result = await api.post("/documentPrintJob/finalizeRows.php", {items: selectedRowID});

    if (result.errorCode > 0) {
        alert(result.errorMessage || "server error");
        state.IsFinalizing.set(false);             // restore on failure
        return;
    }
    // ...success path...
    state.IsFinalizing.set(false);
}
// view side:
IsFinalizing.render((busy) => busy ? Loader(...) : _button({onClick: finalizeChecks}, "Finalize"))
```

### 5.5 Cross-store sync via callbacks

```js
// store A exposes an update hook; store B subscribes while being created:
// in MakeGridStore:   let countUpdateCallback = () => null
//                     return {..., onSelectionUpdate: (cb) => { countUpdateCallback = cb; },
//                               ...}   and calls countUpdateCallback() when its count changes

// in MakePrintControlsStore:
for (const gridStore of jobItemGridStores) {
    gridStore.onSelectionUpdate(() => {
        let total = 0;
        jobItemGridStores.forEach((s) => { total += s.state.SelectedRowCount.get(); });
        state.SelectedRowsCount.set(total);
    });
}
```

### 5.6 Store shape: `state` vs `refs` (never spread refs)

A store bundles two different kinds of members, and they must stay separated:

- **`state`** — reactive `useValue` objects (plus plain derived data). These are
  what view regions subscribe to.
- **`refs`** — `useRef` holders for direct DOM access. These are *not* reactive.

**Return `refs` as one nested object — never `...refs` into the store.**
Spreading flattens DOM handles into the store's top level, where they are
indistinguishable from actions and state keys, invites accidental collisions
(e.g. a future `state` key named like a ref), and breaks the "one object per
concern" readability rule:

```js
// WRONG — refs get flattened into the store:
return { state, ...refs, ...actions };

// RIGHT — refs stay grouped and addressable as store.refs.*:
return { state, refs, ...actions };
// usage:  ref: store.refs.code   —  store.refs.typing.current.value
```

The same rule applies inside any sub-factory: pass the whole `refs` object down
(`createDesktopController({state, refs})`), never its pieces.

### 5.7 Reading the DOM with refs

```js
state.jobItems = items.map((item) => ({...item, selectionCheckbox: useRef(null)}));
// markup:
_checkbox({ref: row.selectionCheckbox, onChange: (e) => onItemSelectionChange(index, e)})
// later in an action:
row.checkboxContainer.current.scrollIntoView();
```

### 5.8 View switching is the page component's job (P14)

**The page component (`page.js`) owns the page-level view switcher.** Section
components (WelcomeScreen, SessionScreen, …) are *passive content*: they render
what they are told to render and never decide whether they are visible. The
switcher is one `View.render` in `page.js`, using `&&` so the inactive branch
is a falsy child (P9) and simply disappears:

```js
// page.js — the decision lives HERE, before the section is even called:
View.render((view) => [
    (view == "WELCOME" && WelcomeScreen(store)),
    (view == "SESSION" && SessionScreen(store)),
])

// welcome.js / session.js — passive content, no View check inside:
export const WelcomeScreen = (store) => [_main({id: 'welcome'}, [...])];
```

Why: if each section guards itself (`View.render(v => v == "X" ? content : null)`),
the render/visibility logic is scattered across every section file, the page
component can't see at a glance which screens exist, and every section keeps a
live subscription even while hidden. One switcher in `page.js` keeps the routing
visible in one place.

**Exception — component-internal toggles** (a keyboard bar inside the session,
a details panel inside a card) *are* allowed to own their `value.render` region:
they are not page-level views, they are part of the section's own content.

---

## 6. Pitfalls (read before debugging)

**P1 — Store factories re-run.** `withStore` calls `makeStore` every time the
component is called, and the component is called (a) once at mount and (b) **every
time an ancestor view region is rebuilt**. A value created inside a factory is
therefore **reset to its initial value** on ancestor rebuilds. If state must
survive, put it in a store created at a higher level (top-level page store, or
store-as-prop — §5.3), or re-derive it in the factory from data that survives
(preloaded globals, parent stores).

**P2 — Render functions must return `null`, not nothing.** `fn` may omit a return
value at *mount* time, but on *re-render* (`set()`) a non-function/non-array
non-null result is called as a function → `TypeError`. Always write
`return null;` in the empty branch.

**P3 — Only `click` and `change` are wired as listeners.** Anything else is
assigned as a property (and ignored by the browser for events). For
`mouseover`/`keydown`/… use `ref` + `element.addEventListener(...)` (in `onLoad`
if it needs to happen after children are drawn).

**P4 — String/number children clobber.** Text is applied via
`parent.innerHTML = text`, which **replaces** the element's whole content. So: at
most one string/number child, and make it the *only* meaningful content of that
element (`_h3({}, "Title")` ✓; `_div({}, [_span({}, "a"), "b"])` ✗ — "a" is gone).
For mixed content use nested elements.

**P5 — Mount `value.render(...)` inside an element, not directly in `buildUI`.**
Wrap it in a `_div({id: "…slot"}, [value.render(fn)])`. (Inside `el` the
null-dom case is guarded; inside `buildUI` at mount it is not.)

**P6 — Attribute assignment, not HTML attributes.** Non-reserved attributes go
through `element[key] = value`. Property names differ from HTML attribute names in
a few cases — most notably `<label for>`: use `htmlFor`. (`id`, `name`, `value`,
`checked`, `disabled`, `placeholder`, `href`, `src`, `type`, `title` work as-is.)

**P7 — `useStore` scope is synchronous.** Valid inside component bodies and store
factories called within `withStore`. Not valid in event handlers, `setTimeout`
callbacks, or after `await` — capture the store in the factory closure instead.

**P8 — `buildUI` clears its container.** The children you pass are the *complete*
content of that container. Don't rely on existing DOM inside it.

**P9 — Falsy child skipping.** `false`, `null`, `undefined`, `""` children are
skipped; `0` renders as `"0"`. Use `cond && _div(...)` for conditional children —
the `false` case disappears cleanly. This also applies **inside `value.render(fn)`
arrays**: the three array-drawing loops (`buildUI`, `el`, `useValue.set`) all skip
falsy entries, so the page-level switcher idiom from §5.8 —
`View.render(view => [(view == "A" && SectionA(store)), (view == "B" && SectionB(store))])` —
works as-is.

**P10 — `set(value, false)` suppresses the UI update.** Useful for batching:
update several values, then let the last `set` (or an explicit one) refresh.
Remember that *other* values' view regions do not auto-refresh from your value's
`set` — cross-value UI updates go through actions that set each value (or the
callback pattern in §5.5).

**P11 — Event handlers must read the latest value at click time.** Closures
created at mount keep working because they call `value.get()` at event time —
always go through `.get()`, never capture a stale local.

**P12 — Module-level globals.** `_stack`, `_tree`, `_contextStack` are shared
module state (single-threaded browser assumptions). Don't load two copies of
these files, and don't expect isolation between scripts.

**P13 — Don't spread `refs` into the store.** If the store factory creates a separate `refs` object for `useRef` holders, return it nested (`{state, refs, ...actions}`), never as `...refs`. Flattened DOM handles mix with actions/state keys, can collide with future `state` keys, and make the store's shape unreadable. See §5.6.

**P14 — Sections must not decide whether they are visible.** The page-level view switcher belongs to `page.js` (one `View.render` with `(view == "X" && Section(store))` children). A section component that wraps itself in `View.render(v => v == "X" ? … : null)` scatters routing logic, hides which screens exist from the page component, and keeps subscriptions alive while hidden. Component-internal toggles (keyboard bar, etc.) are fine inside their section. See §5.8.

---

## 7. Checklist before you ship a feature

- [ ] New UI state → `useValue` inside a store factory, not a free global.
- [ ] Store shape → reactive values under `state`, DOM handles under one nested `refs` object; never `...refs` (P13, §5.6).
- [ ] Tags → named tag helpers only; a missing tag gets a new `_tag` at the end of buildUI.js + export + docs, not a raw `el()` call (§3).
- [ ] View switching → decided in `page.js` before the section is called; sections are passive content (P14, §5.8).
- [ ] Each reactive region: one wrapper element + one `value.render(fn)` inside it.
- [ ] `fn` returns `null` | builder | builder[] — always explicitly.
- [ ] `fn` rebuilds the *whole* wrapper content (buttons included).
- [ ] Text: single string child or nested `_span`s — never mixed after elements.
- [ ] Events: only `onClick`/`onChange` (else `ref` + `addEventListener`).
- [ ] Async: `set(true)` → `await` → `set(false)` on both success and failure.
- [ ] State that must survive parent rebuilds → hoisted to a higher store.
- [ ] `useStore("…")` keys match the `withStore` key exactly; guard `null` if the
      component might render outside that scope.
