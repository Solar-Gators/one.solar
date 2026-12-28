/** Works the garages out beside the page (pit-make.js), so typing and clicking never wait for it. */
import { make } from './pit-make.js';

onmessage = ({ data }) => postMessage(make(data));
