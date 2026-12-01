import { mountAuthenticator } from '@authenticator/core/mount';
import { NativeExtension } from './native.js';

mountAuthenticator(new NativeExtension());
