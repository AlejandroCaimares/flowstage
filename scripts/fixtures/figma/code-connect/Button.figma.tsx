import figma from '@figma/code-connect';
import { Button } from './Button';

figma.connect(
  Button,
  'https://www.figma.com/design/AbC123fileKey/Brew-Design-System?node-id=12-34&t=abc',
  {
    props: { label: figma.string('Label') },
    example: () => <Button>Order</Button>,
  },
);
