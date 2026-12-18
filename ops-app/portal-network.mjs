import { networkInterfaces } from 'node:os';
import { BlockList } from 'node:net';

export const deploymentHost = '10.10.1.20';
export const deploymentSubnets = [1, 10, 20, 30, 40, 50, 60].map(vlan => `10.10.${vlan}.0/24`);

export function portalHost(configured, interfaces = networkInterfaces()) {
  if (configured) return configured;
  return Object.values(interfaces).some(entries => entries?.some(entry => entry.address === deploymentHost))
    ? deploymentHost : '127.0.0.1';
}

const clients = new BlockList();
for (const subnet of deploymentSubnets) clients.addSubnet(subnet.split('/')[0], 24);
clients.addSubnet('127.0.0.0', 8);
clients.addAddress('::1', 'ipv6');

export function deploymentClientAllowed(address = '') {
  return clients.check(address, address.includes(':') ? 'ipv6' : 'ipv4');
}
