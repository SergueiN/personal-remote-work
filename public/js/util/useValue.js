var _stack = [];
var _map = {};
var _contextStack = []
var _allEntryPoints = []; //global registry of every live entry point, across all useValue stores

const _clearTreeNode = (node) => {
    for(let i = 0; i < node.children.length; i++)
    {
        let child = node.children[i];
        child.deleted = true;
        _clearTreeNode(child);
    }
}

//removes an entry point from its store's entryPoints array and from the global registry
const _removeEntryPoint = (entryPoint) => {
    let local = entryPoint.entryPoints;
    if(local)
    {
        let idx = local.indexOf(entryPoint);
        if(idx !== -1) local.splice(idx, 1);
    }
    let gidx = _allEntryPoints.indexOf(entryPoint);
    if(gidx !== -1) _allEntryPoints.splice(gidx, 1);
}

//when an entry point's subtree gets torn down and rebuilt, every OTHER subscription
//whose DOM lives inside that subtree is orphaned. Find those (by DOM containment of
//their container element) and remove them from their store's entryPoints arrays.
//They will be re-registered automatically when the render function runs during the rebuild.
const _invalidateNested = (entryPoint) => {
    if(!entryPoint.containerElement) return;

    let toKill = [];
    for(let i = 0; i < _allEntryPoints.length; i++)
    {
        let other = _allEntryPoints[i];
        if(other === entryPoint || other.deleted) continue;
        if(!other.containerElement) continue;
        //same container means sibling (or shared parent), not a nested child - leave it alone
        if(other.containerElement === entryPoint.containerElement) continue;
        if(entryPoint.containerElement.contains(other.containerElement))
        {
            toKill.push(other);
        }
    }

    for(let i = 0; i < toKill.length; i++)
    {
        toKill[i].deleted = true;
        _removeEntryPoint(toKill[i]);
    }
}

const useValue = (defaultValue) => {

    var value = defaultValue;

    let entryPoints = []

    const get = () => {
        return value;
    }

    const set = (newValue, refreshUI = true, debug = false) => {
        value = newValue;

        if(debug)
        {
            debug = false
        }

        if(refreshUI)
        {
            let oldContextStack = [..._contextStack]

            for(let i = 0; i < entryPoints.length; i++)
            {
                let entryPoint = entryPoints[i];
                if(entryPoint.deleted)
                {
                    _removeEntryPoint(entryPoint);
                    i--;
                    continue;
                }

                //this subtree is about to be torn down (innerHTML = "") and rebuilt.
                //drop any nested subscriptions from other stores so their stale render
                //functions are not kept alive and re-run on the next set().
                _invalidateNested(entryPoint);

                //remove all children from the tree
                _clearTreeNode(entryPoint);
                entryPoint.children = [];
                _contextStack = entryPoint.contextStack

                let dom = entryPoint.renderFunction(value);

                entryPoint.containerElement.innerHTML = "";
                if(Array.isArray(dom))
                {
                    let flattened = dom.flat(Infinity)
                    for(let j=0; j < flattened.length; j++)
                    {
                        // P9: falsy children are skipped (e.g. `(view == "X" && Section(store))`)
                        if(!flattened[j] && flattened[j] !== 0) continue;
                        flattened[j](entryPoint.containerElement)
                    }
                }
                else if(dom !== null)
                {
                    dom(entryPoint.containerElement)
                }
            }

            _contextStack = oldContextStack
        }
    }

    const obj = {
        get,
        set
    }


    const render = (fn, debug = false) => {

        if(debug)
        {
            let breakHere = true
        }

        let contextStack = [..._contextStack]

        return (parentElement) => {

            if(debug)
            {
                let breakHere = true
            }

            var key = Date.now() + Math.random();

            let parent = _stack.length == 0 ? null : _stack[_stack.length - 1];

            let entryPoint = {
                key,
                node: obj,
                parent: null, //this is the parent entry point, not the parent element in the html
                children: [],
                renderFunction: fn,
                entryPoints,
                deleted: false,
                containerElement: parentElement, //this is the parent element in html
                contextStack
            }

            entryPoints.push(entryPoint);
            _allEntryPoints.push(entryPoint);

            if(parent)
            {
                entryPoint.parent = parent;
                parent.children.push(entryPoint);
            }

            _stack.push(entryPoint);

            let dom = fn(value);

            _stack.pop();

            return {
                type: "RENDER",
                dom: dom || null,
                parent: parentElement
            };
        }
    }

    obj.render = render;


    return obj;
}

const withStore = (key, makeFunction, componentFunction) => (props) => {
    const store = makeFunction(props);
    _contextStack.push({key, store});
    let toReturn = componentFunction({...props, store})
    _contextStack.pop();

    return toReturn;
}

const useStore = (key) => {
    for(let i = _contextStack.length - 1; i >= 0; i--)
    {
        let context = _contextStack[i];
        if(context.key == key)
        {
            return context.store;
        }
    }
    return null;
}

export {useValue, withStore, useStore};