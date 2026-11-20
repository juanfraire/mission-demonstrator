import random

def uint32():
    return random.randint(0, 2**32 - 1)

<start> ::= <bundle>

<bundle> ::= "{" <primary_block> "} {" <extension_block>* "} {" <payload_block> "}"

<primary_block> ::= <version> ' | ' <bundle_proc_ctrl_flags> ' | ' <crc_type> ' | ' <dest_eid> ' | ' <source_node_id> ' | ' <report_to_eid> ' | ' <creation_timestamp> ' | ' <lifetime> 

<version> ::= '7'

<crc_type> ::= '0'

<bundle_proc_ctrl_flags> ::= '0'
<block_proc_ctrl_flags> ::= '0'

<dest_eid> ::= <eid>

<source_node_id> ::= <eid>

<report_to_eid> ::= <eid>

<creation_timestamp> ::= <bundle_creation_time> ' ' <seqence_number>
<bundle_creation_time> ::= <uint32>
<seqence_number> ::= <uint32>

<lifetime> ::= <uint32>

<uint32> ::= <digit>+ := uint32()

<eid> ::= <dtn_eid>

<dtn_eid> ::= <dtn_scheme_id> ' ' <dtn_uri>
<dtn_scheme_id> ::= '1'
<dtn_uri> ::= 'none' | <dtn_hier_part>

<dtn_hier_part> ::= '//' <reg_name> '/' <vchar_str>*

# https://datatracker.ietf.org/doc/html/rfc3986
<reg_name> ::= ( <unreserved> | <pct_enc> | <sub_delims> )*
<unreserved> ::= <alphanum> | '-' | '.' | '_' | '~'
<pct_enc> ::= '%' <hexdigit> <hexdigit>
<sub_delims> ::= '!' | '$' | '&' | "'" | '(' | ')' | '*' | '+' | ',' | ';' | '='

# https://datatracker.ietf.org/doc/html/rfc5234
<vchar_str> ::= <char> := str(bytes(<vchar>), 'utf-8')
<vchar> ::= rb'[\x21-\x7e]'

<extension_block> ::= ''

<payload_block> ::= <payload_block_type> ' | ' <payload_block_number> ' | ' <block_proc_ctrl_flags> ' | ' <payload_block_data>
<payload_block_type> ::= '1'
<payload_block_number> ::= '1'
<payload_block_data> ::= <byte>*
