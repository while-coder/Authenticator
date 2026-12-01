import { mountAuthenticator } from '@authenticator/core/mount';
import PopupView from '@authenticator/core/popup-view';
import { NativeExtension } from './native.js';

mountAuthenticator(PopupView, new NativeExtension());
