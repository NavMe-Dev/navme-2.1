import {hosting} from './hosting.js';

export const kitRoot = hosting ? hosting.kit + 'kit/' : '/tour/8844-craver-rd/kit/';
export const vrRoot = hosting ? hosting.vrPanoramas : '/tour/vr-main-campus/assets/';
export const vrRegistry = hosting ? hosting.kit + 'vr-main-campus/scans.json' : vrRoot + 'scans.json';

export function tourRoot(slug) {
  if (hosting) {
    if (['uncc-main-campus', '8844-craver-rd', 'uncc-lift-ramp'].includes(slug))
      return hosting.kit + slug + '/';
    if (!hosting.tours[slug]) throw Error('This tour has no published assets: ' + slug);
    return hosting.tours[slug];
  }
  return slug === 'uncc-lift-ramp' ? kitRoot + 'lift/assets/' : '/tour/' + slug + '/assets/';
}
