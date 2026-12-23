#!/bin/zsh
# Starts the seeing helper: large networks on the Neural Engine, spoken to by the page over 127.0.0.1:5132.
cd "${0:A:h}/.."; M=data/models/coreml
[ $M/helper -nt helper/main.swift ] || swiftc -O helper/main.swift -o $M/helper || exit 1
room=${ROOM:-gpu:$M/moge.mlpackage}; [ -e ${room#*:} ] || room=            # without the room network the person still works
exec $M/helper ${1:-5132} ${PERSON:-ne:$M/david512.mlpackage} $room
