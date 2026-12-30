const api = (() => {

    const baseUrl = window.location.origin + "/api";

    const get = async (path, query = {}) => { //query can be an object or a string (path may also be a full url with ?)
        const hasQuery = path.includes('?');

        if(!path.startsWith('/'))
        {
            path = '/' + path;
        }

        if(typeof query === "string" && query.length > 0) {
            if(hasQuery)
            {
                path += "&" + query;
            } else {
                path += "?" + query;
            }
        }
        else
        {
            let keys = Object.keys(query);
            if(keys.length > 0)
            {
                let queryString = keys.map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`).join('&');
                if(hasQuery)
                {
                    path += "&" + queryString;
                } else {
                    path += "?" + queryString;
                }
            }
        }

        const response = await fetch(baseUrl + path, {
            method: 'GET'
        });

        let textResult = await response.text();
        try
        {
            let json = JSON.parse(textResult);
            return json;
        }
        catch (e)
        {
            return textResult;
        }
    }


    const post = async (path, data, asFormValues = false) => {
        
        if(!path.startsWith('/'))
        {
            path = '/' + path;
        }

        let response = null

        if(asFormValues)
        {
            let formData = new FormData();
            let keys = Object.keys(data);
            for(let i=0; i<keys.length; i++)
            {
                if(Array.isArray(data[keys[i]]))
                {
                    formData.append(keys[i], JSON.stringify(data[keys[i]]));
                }
                else
                {
                    formData.append(keys[i], data[keys[i]]);
                }
            }

            response = await fetch(baseUrl + path, {
                method: 'POST',
                body: formData
            });
        }
        else
        {
            response = await fetch(baseUrl + path, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(data)
            });
        }

        let textResult = await response.text();
        try
        {
            let json = JSON.parse(textResult);
            return json;
        }
        catch (e)
        {
            return textResult;
        }
    }

    return {
        get,
        post
    }

})();