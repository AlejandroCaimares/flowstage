#!/usr/bin/perl
# Serves this Flowstage copy on this computer and opens it in the browser, for machines without Node.
# Perl comes with macOS and most Linux systems. perl serve.pl <folder> <port>
use strict;
use warnings;
use IO::Socket::INET;
use Cwd qw(abs_path);
$| = 1;

my $root = abs_path($ARGV[0] || '.');
my $first = $ARGV[1] || 4500;
my %TYPES = (
  html => 'text/html; charset=utf-8', js => 'text/javascript; charset=utf-8', mjs => 'text/javascript; charset=utf-8',
  css => 'text/css; charset=utf-8', json => 'application/json; charset=utf-8', svg => 'image/svg+xml',
  png => 'image/png', jpg => 'image/jpeg', jpeg => 'image/jpeg', gif => 'image/gif', webp => 'image/webp',
  ico => 'image/x-icon', woff => 'font/woff', woff2 => 'font/woff2', ttf => 'font/ttf', otf => 'font/otf',
  wasm => 'application/wasm', mp4 => 'video/mp4', webm => 'video/webm', mp3 => 'audio/mpeg', txt => 'text/plain; charset=utf-8',
  map => 'application/json',
);

my ($server, $port);
for my $p ($first .. $first + 20) {
  $server = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => $p, Listen => 64, ReuseAddr => 1, Proto => 'tcp');
  if ($server) { $port = $p; last; }
}
die "Could not start: no free port from $first to " . ($first + 20) . "\n" unless $server;

my $url = "http://localhost:$port/";
print "\n  Open in your browser:  $url\n\n  Keep this window open while you look. Close it (or press Ctrl+C) to stop.\n\n";
if ($ENV{FLOWSTAGE_NO_OPEN}) { } elsif ($^O eq 'darwin') { system('open', $url); } else { system("xdg-open '$url' >/dev/null 2>&1 &"); }

sub find_file {
  my ($rel) = @_;
  return undef if $rel =~ m{(^|/)\.\.(/|$)};
  my $file = $root . $rel;
  return $file if -f $file;
  return "$file/index.html" if -d $file && -f "$file/index.html";
  # Single-page apps: an unknown path without an extension gets the nearest index.html.
  if ($rel !~ m{\.[^/]*$}) {
    my $d = $rel;
    while ($d =~ s{/[^/]*$}{}) { return "$root$d/index.html" if -f "$root$d/index.html"; }
    return "$root/index.html" if -f "$root/index.html";
  }
  return undef;
}

$SIG{CHLD} = 'IGNORE';
while (my $c = $server->accept) {
  my $pid = fork();
  if (!defined $pid || $pid) { close $c; next; }   # parent (or no fork): keep accepting
  close $server;
  my $line = <$c>;
  my $path = '/';
  $path = $1 if defined $line && $line =~ m{^\w+\s+(\S+)};
  while (my $h = <$c>) { last if $h =~ /^\r?\n$/; }
  $path =~ s/[?#].*//;
  $path =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;
  my $file = find_file($path);
  if ($file && open(my $fh, '<:raw', $file)) {
    local $/; my $body = <$fh>; close $fh;
    my ($ext) = $file =~ /\.([^.\/]+)$/;
    my $type = $TYPES{lc($ext // '')} || 'application/octet-stream';
    my $asset_headers = '';
    if (substr($file, length($root)) =~ m{/flowstage-assets/}) {
      $asset_headers .= "X-Content-Type-Options: nosniff\r\n";
      $asset_headers .= "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n" if $type eq 'image/svg+xml';
    }
    print $c "HTTP/1.1 200 OK\r\n${asset_headers}Content-Type: $type\r\nContent-Length: " . length($body) . "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
    binmode $c; print $c $body;
  } else {
    my $msg = "Not found: $path";
    print $c "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: " . length($msg) . "\r\nConnection: close\r\n\r\n$msg";
  }
  close $c;
  exit 0;
}
