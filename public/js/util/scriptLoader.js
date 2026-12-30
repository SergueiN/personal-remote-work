var _loadedScripts = {}
var _loadQueue = []

const loadJS = (path) => {
    _loadQueue.push({type: 'js', path})
}

const loadCSS = (path) => {
    _loadQueue.push({type: 'css', path})
}

const _loadNextScriptInQueue = (onFinish) => {
    let nextItem = _loadQueue.shift()
    if(nextItem.type == 'js')
    {
        let newScript = document.createElement('script')
        newScript.onload = () => {
            if(_loadQueue.length == 0)
            {
                onFinish()
            }
            else
            {
                _loadNextScriptInQueue(onFinish)
            }
        }
        document.head.appendChild(newScript)
        newScript.src = nextItem.path
    }
    else if(nextItem.type == 'css')
    {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        document.head.appendChild(link);
        link.onload = () => {
            if(_loadQueue.length == 0)
            {
                onFinish()
            }
            else
            {
                _loadNextScriptInQueue(onFinish)
            }
        }
        link.href = nextItem.path;
    }
    else
    {
        if(_loadQueue.length == 0)
        {
            onFinish()
        }
        else
        {
            _loadNextScriptInQueue(onFinish)
        }
    }
}

const LoadScript = (path, componentReturnFunction) => {

    const isAlreadyLoaded = _loadedScripts[path]

    if(isAlreadyLoaded)
    {
        return componentReturnFunction()
    }
    
    const IsLoading = useValue(true)

    _loadQueue.push({type: "js", path})

    _loadNextScriptInQueue(() => IsLoading.set(false))

    return [
        _div({}, IsLoading.render(isLoading => isLoading ?
            _div({}, `Loading ...`)
        :
            componentReturnFunction()
        ))
    ]
}