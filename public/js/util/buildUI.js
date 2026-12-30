const buildUI = (container, children = []) => () => {
    let containerElement = null
    if(typeof container == "string")
    {
        containerElement = document.getElementById(container);
    }
    else
    {
        containerElement = container;
    }

    if(containerElement)
    {
        containerElement.innerHTML = "";

        if(!Array.isArray(children))
        {
            children = [children];
        }
        else
        {
            children = children.flat(Infinity)
        }

        for(let i=0; i < children.length; i++)
        {
            if(!children[i] && children[i] !== 0) continue;

            let type = typeof children[i];
            if(type == "function")
            {
                let output = children[i](containerElement)
                if(output)
                {
                    if(output.type == "RENDER")
                    {
                        if(Array.isArray(output.dom))
                        {
                            let flattened = output.dom.flat(Infinity);
                            for(let j=0; j < flattened.length; j++)
                            {
                                // P9: falsy children are skipped (e.g. `(view == "X" && Section(store))`)
                                if(!flattened[j] && flattened[j] !== 0) continue;
                                flattened[j](containerElement)
                            }
                        }
                        else
                        {
                            output.dom(containerElement)
                        }
                    }
                    else if(typeof output == "function")
                    {
                        output(containerElement)
                    }
                }
            }
            else if(type == "string")
            {
                containerElement.innerHTML = children[i];
            }
            else if(type == "number")
            {
                containerElement.innerHTML = children[i].toString();
            }
        }
    }
}

 const _el_reservedKeywords = {
    "class": true,
    "onClick": true,
    "onclick": true,
    "onChange": true,
    "onchange": true,
    "style": true,
    "ref": true
}

const el = (tag, attributes = {}, children = [], debug = false) => (parentContainer) => {
    if(debug)
    {
        debug = true;
    }
    let element = document.createElement(tag);

    if(attributes.class)
    {
        element.className = attributes.class;
    }
    if(attributes.onClick)
    {
        element.addEventListener('click', attributes.onClick);
    }
    else if(attributes.onclick)
    {
        element.addEventListener('click', attributes.onclick);
    }
    if(attributes.onChange)
    {
        element.addEventListener('change', attributes.onChange)
    }
    else if(attributes.onchange)
    {
        element.addEventListener('change', attributes.onchange)
    }
    if(attributes.style)
    {
        let keys = Object.keys(attributes.style)
        for(let i=0; i<keys.length; i++)
        {
            element.style[keys[i]] = attributes.style[keys[i]]
        }
    }
    if(attributes.ref)
    {
        attributes.ref.current = element;
    }

    let keys = Object.keys(attributes)
    let k = '';
    for(let i=0; i<keys.length; i++)
    {
        k = keys[i]
        if(_el_reservedKeywords[k])
        {
            continue;
        }
        // ARIA / data attributes have no reflected JS property in all browsers,
        // so set them as real HTML attributes instead of expando properties.
        if(/^(aria-|data-)/.test(k) || k == "role" || k == "for")
        {
            element.setAttribute(k, attributes[k])
        }
        else
        {
            element[k] = attributes[k]
        }
    }
   

    parentContainer.appendChild(element);

    if(!Array.isArray(children))
    {
        children = [children];
    }
    else
    {
        children = children.flat(Infinity)
    }

    for(let i=0; i < children.length; i++)
    {
        if(!children[i] && children[i] !== 0) continue;
        
        let type = typeof children[i];
        if(type == "function")
        {
            //element.appendChild(children[i]());
            let result = children[i](element)
            if(typeof result == "object" && result.type == "RENDER" && result.dom !== null)
            {
                if(Array.isArray(result.dom))
                {
                    result.dom = result.dom.flat(Infinity);
                    
                    for(let j=0; j < result.dom.length; j++)
                    {
                        // P9: falsy children are skipped (e.g. `(view == "X" && Section(store))`)
                        if(!result.dom[j] && result.dom[j] !== 0) continue;
                        result.dom[j](result.parent)
                    }
                }
                else
                {
                    result.dom(result.parent)
                }
            }
        }
        else if(type == "string")
        {
            element.innerHTML = children[i];
        }
        else if(type == "number")
        {
            element.innerHTML = children[i].toString();
        }
    }

    if(attributes.onLoad)
    {
        attributes.onLoad()
    }
    else if(attributes.onload)
    {
        attributes.onload()
    }

    return element;
}

const useRef = (initialValue = null) => {
    return {current: initialValue};
}

const _div = (attr, children = [], debug = false) => el('div', attr, children, debug);
const _button = (attr, children = []) => el('button', attr, children);
const _table = (attr, children = []) => el('table', attr, children);
const _tr = (attr, children = []) => el('tr', attr, children);
const _td = (attr, children = []) => el('td', attr, children);
const _th = (attr, children = []) => el('th', attr, children);
const _thead = (attr, children = []) => el('thead', attr, children);
const _tbody = (attr, children = []) => el('tbody', attr, children);
const _radio = (attr, children = []) => el('input', {...attr, type: "radio"}, null);
const _text = (attr, children = []) => el('input', {...attr, type: "text"}, null);
const _checkbox = (attr, children = []) => el('input', {...attr, type: "checkbox"}, null);
const _hidden = (attr, children = []) => el('input', {...attr, type: "hidden"}, null);
const _label = (attr, children = []) => el('label', attr, children);
const _span = (attr, children = []) => el('span', attr, children);
const _a = (attr, children = []) => el('a', attr, children);
const _h1 = (attr, children = []) => el('h1', attr, children);
const _h2 = (attr, children = []) => el('h2', attr, children);
const _h3 = (attr, children = []) => el('h3', attr, children);
const _h4 = (attr, children = []) => el('h4', attr, children);
const _h5 = (attr, children = []) => el('h5', attr, children);
const _h6 = (attr, children = []) => el('h6', attr, children);
const _select = (attr, children = []) => el('select', attr, children);
const _option = (attr, children = []) => el('option', attr, children);
const _ul = (attr, children = []) => el('ul', attr, children);
const _ol = (attr, children = []) => el('ol', attr, children);
const _li = (attr, children = []) => el('li', attr, children);
const _hr = (attr, children = []) => el('hr', attr, children);
const _form = (attr, children = []) => el('form', attr, children);
const _input = (attr, children = []) => el('input', attr, children);
const _br = () => el('br');
const _textarea = (attr, children = []) => el('textarea', attr, children);
const _strong = (attr, children = []) => el('strong', attr, children);
const _center = (attr, children = []) => el('center', attr, children);
const _img = (attr) => el('img', attr);
const _p = (attr, children = []) => el('p', attr, children);
const _b = (attr, children = []) => el('b', attr, children);
const _pre = (attr, children = []) => el('pre', attr, children);
const _main = (attr, children = []) => el('main', attr, children);
const _small = (attr, children = []) => el('small', attr, children);
const _section = (attr, children = []) => el('section', attr, children);
const _nav = (attr, children = []) => el('nav', attr, children);
const _dialog = (attr, children = []) => el('dialog', attr, children);

export {buildUI, el, useRef, _div, _button, _table, _tr, _td, _th, _thead, _tbody, _radio, _text, _checkbox, _hidden, _input, _label, _span, _a, _h1, _h2, _h3, _h4, _h5, _h6, _select, _option, _ul, _ol, _li, _hr, _br, _form, _textarea, _strong, _center, _img, _p, _b, _pre, _main, _small, _section, _nav, _dialog};

