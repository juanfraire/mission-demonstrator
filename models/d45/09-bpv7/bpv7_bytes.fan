import cbor2

def eid_to_list(eid):
    scheme_id, uri = str(eid).split(" ")
    return [int(scheme_id), uri]

include('bpv7.fan')

# To generate MTCP CLA packets, comment this out.
# https://datatracker.ietf.org/doc/draft-ietf-dtn-mtcpcl/
#<start> ::= <mtcp_bundle_hex>
<start> ::= <bundle_hex>

<mtcp_bundle_hex> ::= <byte>+ := cbor2.dumps(bytes(<bundle_bytes>)).hex()

<bundle_hex> ::= <byte>+ := bytes(<bundle_bytes>).hex()
<bundle_bytes> ::= <byte>+ := b'\x9f' + <primary_block_bytes> + <payload_block_bytes> + b'\xff'

<primary_block_bytes> ::= <byte>+ := cbor2.dumps([ int(<version>), int(<bundle_proc_ctrl_flags>), int(<crc_type>), eid_to_list(<dest_eid>), eid_to_list(<source_node_id>), eid_to_list(<report_to_eid>), [int(<bundle_creation_time>), int(<seqence_number>)], int(<lifetime>) ])

<payload_block_bytes> ::= <byte>+ := cbor2.dumps([ int(<payload_block_type>), int(<payload_block_number>), int(<block_proc_ctrl_flags>), int(<crc_type>), bytes(<payload_block_data>) ])
