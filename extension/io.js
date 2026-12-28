export function io(object, method, args, cancel) {
    return new Promise((resolve, reject) => {
        object[`${method}_async`](...args, cancel, (source, result) => {
            try {
                resolve(source[`${method}_finish`](result));
            } catch (error) {
                reject(error);
            }
        });
    });
}
