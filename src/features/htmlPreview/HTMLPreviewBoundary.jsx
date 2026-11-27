import { Component } from 'react';
import { t } from '../../i18n/zh-Hans.js';

// A failure inside the HTML tools stays in the preview pane; the editor,
// tabs and unsaved text remain usable.
export class HTMLPreviewBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('HTML preview failed', error); }
  componentDidUpdate(previous) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? <p className="html-preview-error" role="alert">{t('app.html_preview_failed')}</p> : this.props.children;
  }
}
