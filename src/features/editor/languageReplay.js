// Monaco 0.54 does not notify a late onLanguage subscriber about a language
// already requested by a model. Lazy contributions need that notification.
export function installLanguageReplay(languages, languageIds, initialLanguageIds = []) {
  const original = languages.onLanguage;
  const encountered = new Set(initialLanguageIds);
  const subscriptions = new Set();
  const markers = [...new Set(languageIds)].map((id) => original.call(languages, id, () => encountered.add(id)));
  let disposed = false;

  const replay = (id, callback) => {
    if (disposed) return original.call(languages, id, callback);
    let active = true;
    let fired = false;
    let subscription;
    const invoke = () => {
      if (!active || fired) return;
      fired = true;
      subscription?.dispose();
      subscriptions.delete(handle);
      return callback();
    };
    const handle = { dispose() {
      active = false;
      subscription?.dispose();
      subscriptions.delete(handle);
    } };
    subscriptions.add(handle);
    subscription = original.call(languages, id, invoke);
    if (encountered.has(id)) invoke();
    return handle;
  };
  languages.onLanguage = replay;

  return { dispose() {
    if (disposed) return;
    disposed = true;
    markers.forEach((subscription) => subscription.dispose());
    [...subscriptions].forEach((subscription) => subscription.dispose());
    if (languages.onLanguage === replay) languages.onLanguage = original;
    encountered.clear();
  } };
}
