package SystemPartDefinitions {
    public import FailureModes::*;

    part def Satellite {
        part GSL {
            metadata GSLFailure:FIT1;
        } 
        part Data {
            metadata DataFailure:FIT1;
        }
        part ISL {
            metadata ISLFailure:FIT1;
        }
        part Rest {
            metadata RestFailure:FIT1;
        }
    }

    part def GroundStation {
        metadata FailureGS:FIT1;
    }
}

package SystemPartsTree {
    public import SystemPartDefinitions::*;

    part def basic {
        // 3 Satellites and 2 Groundstations
        part sat1 : Satellite[1]{
            part GSL {
                metadata GSLFailureSat1:FIT1;
            }
            part Data {
                metadata DataFailureSat1:FIT1;
            }
            part ISL {
                metadata ISLSat1:FIT1;
            }
            part Rest {
                metadata RestFailureSat1:FIT1;
            }
        }
        
        part sat2 : Satellite[1]{
            part GSL {
                metadata GSLFailureSat2:FIT1;
            }
            part Data {
                metadata DataFailureSat2:FIT1;
            }
            part ISL {
                metadata ISLSat2:FIT1;
            }
            part Rest {
                metadata RestFailureSat2:FIT1;
            }
        }

        part sat3 : Satellite[1]{
            part GSL {
                metadata GSLFailureSat3:FIT1;
            }
            part Data {
                metadata DataFailureSat3:FIT1;
            }
            part ISL {
                metadata ISLSat3:FIT1;
            }
            part Rest {
                metadata RestFailureSat3:FIT1;
            }
        }

        part GS1 : GroundStation[1]{
            metadata FailureGS1:FIT1;
        }

        part GS2 : GroundStation[1]{
            metadata FailureGS2:FIT1;
        }
    }
}

package FaultTree {
    public import SystemPartDefinitions::*;
    public import SystemPartsTree::*;
    public import DGBMetadata::DFTElements::*;
    public import FailureModes::*;

    metadata Groundstations:AND about
        basic::GS1::FailureGS1,
        basic::GS2::FailureGS2;

    metadata ISLSat1OR:OR about
        basic::sat1::ISL::ISLSat1,
        basic::sat1::Rest::RestFailureSat1;
    
    metadata ISLSat2OR:OR about
        basic::sat2::ISL::ISLSat2,
        basic::sat2::Rest::RestFailureSat2;
    
    metadata ISLSat3OR:OR about
        basic::sat3::ISL::ISLSat3,
        basic::sat3::Rest::RestFailureSat3;
    
    metadata GSLSat1OR:OR about
        basic::sat1::GSL::GSLFailureSat1,
        basic::sat1::Rest::RestFailureSat1;
    
    metadata GSLSat2OR:OR about
        basic::sat2::GSL::GSLFailureSat2,
        basic::sat2::Rest::RestFailureSat2;
    
    metadata GSLSat3OR:OR about
        basic::sat3::GSL::GSLFailureSat3,
        basic::sat3::Rest::RestFailureSat3;
    
    metadata DataSat1OR:OR about
        basic::sat1::Data::DataFailureSat1,
        basic::sat1::Rest::RestFailureSat1;

    metadata DataSat2OR:OR about
        basic::sat2::Data::DataFailureSat2,
        basic::sat2::Rest::RestFailureSat2;

    metadata DataSat3OR:OR about
        basic::sat3::Data::DataFailureSat3,
        basic::sat3::Rest::RestFailureSat3;

    //sat1 is master, sat2 and sat3 are slaves
    metadata datafromSat3Sat1M:OR about
        DataSat3OR,
        ISLSat3OR,
        ISLSat2OR,
        ISLSat1OR;

    metadata datafromSat2Sat1M:OR about
        DataSat2OR,
        ISLSat1OR,
        ISLSat2OR;

    metadata datafromSat2orSat3:AND about 
        datafromSat3Sat1M, 
        datafromSat2Sat1M;

    metadata DataSat1:AND about
        DataSat1OR,
        datafromSat2orSat3;

    metadata GroundSat1:OR about
        GSLSat1OR,
        Groundstations;

    metadata Sat1Master:OR about
        GroundSat1,
        DataSat1, 
        basic::sat1::Rest::RestFailureSat1;

    //sat2 is master
    metadata datafromSat1Sat2M:OR about
        DataSat1OR,
        ISLSat1OR,
        ISLSat2OR;

    metadata datafromSat3Sat2M:OR about
        DataSat3OR,
        ISLSat2OR,
        ISLSat3OR;

    metadata datafromSat3orSat1:AND about 
        datafromSat1Sat2M, 
        datafromSat3Sat2M;

    metadata DataSat2:AND about
        DataSat2OR,
        datafromSat3orSat1;

    metadata GroundSat2:OR about
        GSLSat2OR,
        Groundstations;

    metadata Sat2Master:OR about
        GroundSat2,
        DataSat2,
        basic::sat2::Rest::RestFailureSat2;

    //sat3 is master
    metadata datafromSat1Sat3M:OR about
        DataSat1,
        ISLSat1OR,
        ISLSat2OR,
        ISLSat3OR;

    metadata datafromSat2Sat3M:OR about
        DataSat2,
        ISLSat2OR,
        ISLSat3OR;

    metadata datafromSat2orSat1:AND about 
        datafromSat1Sat3M, 
        datafromSat2Sat3M;

    metadata dataAcquisitionSat3:AND about
        DataSat3OR,
        datafromSat2orSat1;

    metadata GroundSat3:OR about
        GSLSat3OR,
        Groundstations;

    metadata Sat3Master:OR about
        GroundSat3,
        dataAcquisitionSat3,
        basic::sat3::Rest::RestFailureSat3;

    metadata operationalConfig:AND about
        Sat1Master,
        Sat2Master,
        Sat3Master;

    metadata TLE:TOP_LEVEL about operationalConfig;
}