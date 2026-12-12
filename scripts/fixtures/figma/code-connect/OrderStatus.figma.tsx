import figma from '@figma/code-connect';
import { OrderStatus } from './OrderStatus';

// The second call has no props object: the parser must still find it.
figma.connect(
  OrderStatus,
  'https://www.figma.com/design/AbC123fileKey/Brew-Design-System?node-id=56%3A78',
);
