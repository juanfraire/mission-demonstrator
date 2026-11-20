# Contact Plan to Modest Converter (cp2modest)
# - unidirectional contacts: not supported
# - several contacts in time slot: not supported
# - nodes should be created 1..NODES
# - nodes are either tx or rx, but not both

import sys
from datetime import date


class Contact:
    def __init__(self, frm, to, start, end, rate, prob):
        self.frm = frm
        self.to = to
        self.start = start
        self.end = end
        self.rate = rate
        self.prob = prob
        self.capacity = rate * (end - start)

    def __repr__(self):
        return "%s->%s(%d-%d)[%d]" % (self.frm, self.to, self.start, self.end, self.capacity)


#####################
# cp2modest function
#####################
# translate from a contact plan to a modest file, considering the following arguments:
# cp_file_name: name of the input contact plan file (ION format)
# modest_file_name: name of output modest file
# reliable: boolean indicating if "ack" are present in the model
# nop: boolean indicating if "nop" are present in the model
# tau: boolean indicating if "tau" are present in the model
# num_copies: number of copies allowed in the model
# src_node: node id from which copies are transmitted
# dst_node: node id to which copies are destined to
# max_nodes: nodes id higher than this will be ignored when parsing the contact plan (-1 disable the limit)
# max_slots: slots than this will be ignored when parsing the contact plan (-1 disable the limit)
# contacts_not_present_prob: List[float] which is position i has the failure probability of the i-listed contact in cp
def cp2modest(cp_file_name, modest_file_name, reliable, nop, tau, num_copies, src_node, dst_node, max_nodes, max_slots, contacts_present_prob=None):
    ########################
    # load contact plan
    ########################

    contact_plan = []
    nodes = set()
    prob_was_not_present = False
    with open(cp_file_name, 'r') as file:
        for contact in file.readlines():
            if contact[0] == '#':
                continue
            if not contact.startswith('a contact'):
                continue
            fields = contact.split(' ')[2:]  # ignore "a contact"
            start, end, frm, to, rate = map(int, fields[:5])
            if contacts_present_prob is not None:
                prob = contacts_present_prob.pop(0)
            elif len(fields) >= 6:
                prob = float(fields[5])
            else:
                prob = 0.5
                prob_was_not_present = True
            nodes.add(frm)
            nodes.add(to)
            contact_plan.append(
                Contact(start=start, end=end, frm=frm, to=to, rate=rate, prob=prob))
    file.close()
    if prob_was_not_present:
        print('Warning: probability values not found in {} - setting 0.5 as default'.format(cp_file_name))

    # sort and complete node list
    nodes = range(min(nodes), max(nodes) + 1)
    print('Contact plan: {} contacts were read for {} nodes: {}.'.format(len(contact_plan), len(nodes), nodes))

    # calculate slots
    times = []
    for contact in contact_plan:
        times.append(contact.start)
        times.append(contact.end)
    times = list(set(times))
    times.sort()
    print('Time slots: {} time slots '.format(len(times) - 1), end='')
    for t in range(len(times) - 1):
        print('({},{}) '.format(times[t], times[t + 1]), end='')
    print("")

    # limit nodes and contacts
    if max_nodes != -1:
        nodes = nodes[:max_nodes]
        print('Nodes limited to {}.'.format(len(nodes)))
    if max_slots != -1:
        times = times[:max_slots + 1]
        print('Slots limited to {} ({},{}).'.format(len(times) - 1, times[-2], times[-1]))

    ########################
    # write modest file
    ########################

    file = open(modest_file_name, "w")

    # constants
    file.write('// Modest model ({} copies) for contact plan in {}\n'.format(num_copies, cp_file_name))
    file.write('// Created with cp2modest in {}\n'.format(date.today()))
    file.write('\n')
    file.write('const int NODES = {};\n'.format(len(nodes)))
    # file.write('const int SLOTS = {};\n'.format(len(times) - 1))
    file.write('const int COPIES = {};\n'.format(num_copies))
    file.write('\n')
    file.write('action sync;\n')
    # file.write('int(0..SLOTS + 1) slot;\n')
    file.write('\n')

    # transients
    file.write('transient int(0..NODES) ')
    for node in nodes[:-1]:
        file.write('dest{}, '.format(node))
    file.write('dest{};\n'.format(nodes[-1]))

    file.write('transient int(0..COPIES) ')
    for node in nodes[:-1]:
        file.write('data{}, '.format(node))
    file.write('data{};\n'.format(nodes[-1]))

    if reliable:
        file.write('transient int(0..NODES) ')
        for node in nodes[:-1]:
            file.write('ack{}, '.format(node))
        file.write('ack{};\n'.format(nodes[-1]))

    file.write('\n')

    if not tau:
        # actions (tx/rx)
        for node1 in nodes:
            for node2 in nodes:
                if node1 != node2:
                    # check if contact between nodes exists
                    contact_exists = False
                    for contact in contact_plan:
                        if contact.frm == node1 and contact.to == node2:
                            contact_exists = True
                        if contact.frm == node2 and contact.to == node1:
                            contact_exists = True
                    if contact_exists:
                        file.write('action ')
                        for copy in range(1, num_copies + 1):
                            file.write('snd{}to{}_{}, '.format(node1, node2, copy))
                        file.write('rcv{}to{};\n'.format(node1, node2))

        # actions (nop) comment by @fraverta
        # if nop:
        #     file.write('action ')
        #     for node in nodes[:-1]:
        #         file.write('nop{}, '.format(node))
        #     file.write('nop{};\n'.format(nodes[-1]))

    #Add by @fraverta
    if nop:
        file.write('action ')
        for node in nodes[:-1]:
            file.write('nop{}, '.format(node))
        file.write('nop{};\n'.format(nodes[-1]))

        file.write('\n')

    file.write('transient bool success;\n')
    file.write('property PmaxSuccess = Pmax(<> success);\n')
    file.write('\n')

    # # clock
    # file.write('process Clock()\n')
    # file.write('{\n')
    # file.write('   sync {= slot = min(slot + 1, SLOTS + 1) =};\n')
    # file.write('   Clock()\n')
    # file.write('}\n')
    # file.write('\n')

    # processes
    for node in nodes:
        file.write('process Node{}(int(0..COPIES) copies)\n'.format(node))
        file.write('{\n')

        if node == dst_node:
            file.write('   with(success == (copies != 0))\n')
            file.write('   {\n')

        for t in range(len(times) - 1):

            # contacts in this time slot
            snd_contacts = []
            rcv_contacts = []
            for contact in contact_plan:
                if contact.start <= times[t] and contact.end >= times[t + 1]:
                    if contact.frm == node:
                        # print('frm - slot:{0:} [{1:2d}] - node{2:} - {3:}'.format(t, times[t], node, contact))
                        snd_contacts.append(contact)
                    if contact.to == node:
                        # print('rcv - slot:{0:} [{1:2d}] - node{2:} - {3:}'.format(t, times[t], node, contact))
                        rcv_contacts.append(contact)

            # some checking and warnings
            if len(snd_contacts) > 1 or len(rcv_contacts) > 1:
                if len(snd_contacts) > 1 and len(rcv_contacts) > 1:
                        print("Warning: node {} has more than 1 contact in slot {} ({}-{})"
                              "- cosidering only {} and {}".format(node, t, times[t], times[t + 1], snd_contacts[0],
                                                               rcv_contacts[0]))
                elif len(snd_contacts) > 1:
                    print("Warning: node {} has more than 1 contact in slot {} ({}-{})"
                          "- cosidering only {}".format(node, t, times[t], times[t + 1], snd_contacts[0]))
                else:
                    print("Warning: node {} has more than 1 contact in slot {} ({}-{})"
                          "- cosidering only {}".format(node, t, times[t], times[t + 1], rcv_contacts[0]))

            if (snd_contacts and not rcv_contacts) or (not snd_contacts and rcv_contacts):
                print("Warning: node {} has unidirectional contact in slot {} ({}-{})"
                      "- ignoring contact".format(node, t, times[t], times[t + 1]))
                continue

            # write process
            if not snd_contacts and not rcv_contacts:
                if t == len(times) - 2 and node != dst_node:
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write('   sync\n')
                else:
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write('   sync;\n')
            else:
                if node == dst_node:
                    file.write('   ')  # more indent
                file.write('   alt {{ // slot {} ({},{}): communicate with {}\n'.format(t, times[t], times[t + 1],
                                                                                        snd_contacts[0].to))
                if nop:
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write('   :: nop{}; sync // do nothing in this slot\n'.format(node))

                if reliable:
                    # send reliably
                    for copy in range(1, num_copies + 1):
                        line = '   :: when(copies >= {}) '.format(copy)
                        if tau:
                            line += 'tau; sync palt '
                        else:
                            line += 'snd{}to{}_{}; sync palt '.format(snd_contacts[0].frm, snd_contacts[0].to, copy)
                        line += '{{ :{}: '.format(snd_contacts[0].prob)
                        line += '{{= data{} = {}, '.format(node, copy)
                        line += 'dest{} = {}, '.format(node, snd_contacts[0].to)
                        line += '2: copies -= ack{} == {} ? {} : 0 =}} '.format(snd_contacts[0].to, node, copy)
                        line += ':{}: {{= /* lost */ =}} }}\n'.format(round(1 - snd_contacts[0].prob, 2))
                        if node == dst_node:
                            file.write('   ')  # more indent
                        file.write(line)
                    # receive reliably
                    if tau:
                        line = '   :: tau; sync '
                    else:
                        line = '   :: rcv{}to{}; sync '.format(rcv_contacts[0].frm, rcv_contacts[0].to)
                    line += '{{= 1: copies += dest{} == {} ? '.format(rcv_contacts[0].frm, rcv_contacts[0].to)
                    line += 'data{} : 0, 1: ack{} = {} =}}\n'.format(rcv_contacts[0].frm, node, rcv_contacts[0].frm)
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write(line)
                else:
                    # send unreliably
                    for copy in range(1, num_copies + 1):
                        line = '   :: when(copies >= {}) '.format(copy)
                        if tau:
                            line += 'tau; sync palt '
                        else:
                            line += 'snd{}to{}_{}; sync palt '.format(snd_contacts[0].frm, snd_contacts[0].to, copy)
                        line += '{{ :{}: '.format(snd_contacts[0].prob)
                        line += '{{= data{} = {}, '.format(node, copy)
                        line += 'dest{} = {}, '.format(node, snd_contacts[0].to)
                        line += 'copies -= {} =}} '.format(copy)
                        line += ':{}: {{= copies -= {} =}} }}\n'.format(round(1 - snd_contacts[0].prob, 2), copy)
                        if node == dst_node:
                            file.write('   ')  # more indent
                        file.write(line)
                    # receive unreliably
                    if tau:
                        line = '   :: tau; sync '
                    else:
                        line = '   :: rcv{}to{}; sync '.format(rcv_contacts[0].frm, rcv_contacts[0].to)
                    line += '{{= 1: copies += dest{} == {} ? '.format(rcv_contacts[0].frm, rcv_contacts[0].to)
                    line += 'data{} : 0 =}}\n'.format(rcv_contacts[0].frm)
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write(line)

                if t == len(times) - 2 and node != dst_node:
                    file.write('   }\n')
                else:
                    if node == dst_node:
                        file.write('   ')  # more indent
                    file.write('   };\n')

        if node == dst_node:
            file.write('      stop // done, only in goal node\n')
            file.write('   }\n')

        file.write('}\n\n')

    # clocks
    file.write('par {\n')
    # file.write(':: Clock()\n')
    for node in nodes:
        if node == src_node:
            file.write(':: Node{}({})\n'.format(node, num_copies))
        else:
            file.write(':: Node{}(0)\n'.format(node))
    file.write('}\n')

    file.close()


########################
# main program
########################

# Example contact plan (Pedro) tau=false
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_reliable.modest",
#           reliable=True,
#           nop=False,
#           tau=False,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_unreliable.modest",
#           reliable=False,
#           nop=False,
#           tau=False,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_reliable_nop.modest",
#           reliable=True,
#           nop=True,
#           tau=False,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_unreliable_nop.modest",
#           reliable=False,
#           nop=True,
#           tau=False,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# # Example contact plan (Pedro) tau=true
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_reliable_tau.modest",
#           reliable=True,
#           nop=False,
#           tau=True,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_unreliable_tau.modest",
#           reliable=False,
#           nop=False,
#           tau=True,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_reliable_nop_tau.modest",
#           reliable=True,
#           nop=True,
#           tau=True,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
# cp2modest(cp_file_name="contact_plan_2.txt",
#           modest_file_name="contact_plan_2_unreliable_nop_tau.modest",
#           reliable=False,
#           nop=True,
#           tau=True,
#           num_copies=2,
#           src_node=1,
#           dst_node=5,
#           max_nodes=-1,
#           max_slots=-1)
#
# # #############################################################################
# # # Walker constellation with 1 ground spot: (1) ground station, (2,11) ground spots, (12, 23) satellites
# # # Node 1 -> node 16 (at t:4691) [slot67] and then node 16 -> 5 (at t:6428) [slot95]
# # # To reach this point, at least 100 slots are needed to cover the topology.
# # for slots in list(range(50, 550 + 1, 100)) + [1157]:
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_unreliable.modest",
# #               reliable=False,
# #               nop=False,
# #               tau=False,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_reliable.modest",
# #               reliable=True,
# #               nop=False,
# #               tau=False,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_unreliable_nop.modest",
# #               reliable=False,
# #               nop=True,
# #               tau=False,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_reliable_nop.modest",
# #               reliable=True,
# #               nop=True,
# #               tau=False,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     # tau=true
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_unreliable_tau.modest",
# #               reliable=False,
# #               nop=False,
# #               tau=True,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_reliable_tau.modest",
# #               reliable=True,
# #               nop=False,
# #               tau=True,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_unreliable_nop_tau.modest",
# #               reliable=False,
# #               nop=True,
# #               tau=True,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
# #     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan.txt",
# #               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-" + str(slots) + "slots_reliable_nop_tau.modest",
# #               reliable=True,
# #               nop=True,
# #               tau=True,
# #               num_copies=2,
# #               src_node=1,  # 1 = GS Cordoba
# #               dst_node=5,  # 5 = ground spot
# #               max_nodes=-1,
# #               max_slots=slots)
#
# #############################################################################
# # Walker constellation with 1 ground spot: (1) ground station, (2,11) ground spots, (12, 23) satellites
# # Node 1 -> Node16 (at t:4691) [slot0] and then Node16 -> Node5 (at t:6428) [slot27]
# # To reach this point, at least 100 slots are needed to cover the topology.
# for slots in list(range(50, 550 + 1, 100)) + [1157]:
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_unreliable.modest",
#               reliable=False,
#               nop=False,
#               tau=False,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_reliable.modest",
#               reliable=True,
#               nop=False,
#               tau=False,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_unreliable_nop.modest",
#               reliable=False,
#               nop=True,
#               tau=False,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_reliable_nop.modest",
#               reliable=True,
#               nop=True,
#               tau=False,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     # tau=true
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_unreliable_tau.modest",
#               reliable=False,
#               nop=False,
#               tau=True,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_reliable_tau.modest",
#               reliable=True,
#               nop=False,
#               tau=True,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_unreliable_nop_tau.modest",
#               reliable=False,
#               nop=True,
#               tau=True,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)
#     cp2modest(cp_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated.txt",
#               modest_file_name="walker-12leo-1gs-10gt-24hrs-contact-plan-truncated-" + str(slots) + "slots_reliable_nop_tau.modest",
#               reliable=True,
#               nop=True,
#               tau=True,
#               num_copies=2,
#               src_node=1,  # 1 = GS Cordoba
#               dst_node=5,  # 5 = ground spot
#               max_nodes=-1,
#               max_slots=slots)

